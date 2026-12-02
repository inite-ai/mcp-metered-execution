/**
 * Runs every (arm, task, repetition) once and writes one JSON file per episode with the full
 * conversation, plus the row the report is built from. Finished episodes are skipped on a rerun.
 *
 *   ANTHROPIC_API_KEY=... npx tsx src/run.ts [--model claude-opus-5-5] [--reps 3] [--arms direct,search] [--tasks t01,t05] [--out results/x]
 */
import Anthropic from '@anthropic-ai/sdk'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { ARMS, PROGRAM_TOOL, SYSTEM, toolsFor, type Arm } from './arms.ts'
import { DISTRACTORS } from './catalog.ts'
import { buildWorld } from './data.ts'
import { executorFor } from './executor.ts'
import { TASKS, extractAnswer, wrongFields, type Task } from './tasks.ts'

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf('--' + name)
  return i > 0 ? process.argv[i + 1]! : fallback
}
const MODEL = arg('model', 'claude-opus-5-5')
const EFFORT = arg('effort', 'medium') as 'low' | 'medium' | 'high'
const REPS = Number(arg('reps', '3'))
const OUT = arg('out', `results/${MODEL}`)
const arms = arg('arms', ARMS.join(',')).split(',') as Arm[]
const tasks = TASKS.filter((t) => arg('tasks', '').split(',').some((p) => t.id.startsWith(p)))
const MAX_ROUND_TRIPS = 60
const MAX_EPISODE_MS = 15 * 60_000
const CONCURRENCY = Number(arg('concurrency', '4'))

/** USD per million tokens: input, output, cache read, cache write (5-minute). */
const PRICES: Record<string, [number, number, number, number]> = {
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
}

const world = buildWorld()
const client = new Anthropic({ maxRetries: 6 })
const distractorNames = new Set(DISTRACTORS.map((d) => d.name))

export interface Row {
  arm: Arm
  task: string
  kind: Task['kind']
  rep: number
  model: string
  /** ok: the model gave a final message. Anything else is not a wrong answer but a run that did not finish. */
  status: 'ok' | 'api_error' | 'round_trip_limit' | 'time_limit' | 'stopped'
  detail?: string
  correct: boolean
  wrong: string[]
  roundTrips: number
  firstPromptTokens: number
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
  costUsd: number
  modelMs: number
  directCalls: number
  programs: number
  programFailures: number
  nestedCalls: number
  searches: number
  toolResultChars: number
}

async function episode(arm: Arm, task: Task, rep: number): Promise<{ row: Row; messages: Anthropic.Messages.MessageParam[]; calls: unknown[] }> {
  const x = executorFor(world, DISTRACTORS)
  const tools = toolsFor(arm, x.defs)
  const messages: Anthropic.Messages.MessageParam[] = [{ role: 'user', content: task.prompt(world) }]
  const calls: unknown[] = []
  const row: Row = {
    arm, task: task.id, kind: task.kind, rep, model: MODEL, status: 'ok', correct: false, wrong: Object.keys(task.fields),
    roundTrips: 0, firstPromptTokens: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costUsd: 0, modelMs: 0,
    directCalls: 0, programs: 0, programFailures: 0, nestedCalls: 0, searches: 0, toolResultChars: 0,
  }
  const started = Date.now()
  let finalText = ''
  try {
    for (;;) {
      if (row.roundTrips >= MAX_ROUND_TRIPS) { row.status = 'round_trip_limit'; break }
      if (Date.now() - started > MAX_EPISODE_MS) { row.status = 'time_limit'; break }
      const t0 = Date.now()
      const res = await client.messages.create(
        { model: MODEL, max_tokens: 16000, system: SYSTEM, tools, messages, cache_control: { type: 'ephemeral' }, output_config: { effort: EFFORT } },
        { timeout: 5 * 60_000 },
      )
      const ms = Date.now() - t0
      if (res.model !== MODEL) throw new Error(`asked for ${MODEL}, served by ${res.model}`)
      const u = res.usage
      const read = u.cache_read_input_tokens ?? 0
      const write = u.cache_creation_input_tokens ?? 0
      if (row.roundTrips === 0) row.firstPromptTokens = u.input_tokens + read + write
      row.roundTrips++
      row.inputTokens += u.input_tokens
      row.cacheReadTokens += read
      row.cacheWriteTokens += write
      row.outputTokens += u.output_tokens
      row.modelMs += ms
      calls.push({ ms, stop: res.stop_reason, usage: u })
      messages.push({ role: 'assistant', content: res.content })
      row.searches += res.content.filter((b) => b.type === 'server_tool_use').length
      if (res.stop_reason === 'pause_turn') continue
      if (res.stop_reason === 'end_turn') {
        finalText = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n')
        break
      }
      if (res.stop_reason !== 'tool_use') { row.status = 'stopped'; row.detail = String(res.stop_reason); break }
      const results: Anthropic.Messages.ToolResultBlockParam[] = []
      for (const block of res.content) {
        if (block.type !== 'tool_use') continue
        const input = (block.input ?? {}) as Record<string, unknown>
        let text: string
        let isError = false
        if (block.name === PROGRAM_TOOL && arm !== 'direct' && arm !== 'search') {
          row.programs++
          if (typeof input.program !== 'string') { text = 'Missing argument: program.'; isError = true }
          else {
            const r = await x.run(input.program).catch((e: Error) => ({ rejected: e.message }))
            if ('rejected' in r) { text = `Rejected before it ran: ${r.rejected}`; isError = true; row.programFailures++ }
            else {
              row.nestedCalls += r.receipt.usage.toolCalls ?? 0
              if (r.status !== 'completed') row.programFailures++
              text = JSON.stringify({ status: r.status, output: r.output, error: r.error, usage: r.receipt.usage })
              calls.push({ program: input.program, status: r.status, usage: r.receipt.usage, error: r.error })
            }
          }
        } else {
          row.directCalls++
          const r = distractorNames.has(block.name) ? x.host.get(block.name)!.call(input, new AbortController().signal) : Promise.resolve(x.call(block.name, input))
          const out = await r
          isError = out.isError === true
          text = (out.content as { text: string }[])[0]!.text
        }
        row.toolResultChars += text.length
        results.push({ type: 'tool_result', tool_use_id: block.id, content: text, ...(isError ? { is_error: true } : {}) })
      }
      messages.push({ role: 'user', content: results })
    }
  } catch (e) {
    row.status = 'api_error'
    row.detail = e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : String(e)
  }
  const p = PRICES[MODEL]
  if (p) row.costUsd = (row.inputTokens * p[0] + row.outputTokens * p[1] + row.cacheReadTokens * p[2] + row.cacheWriteTokens * p[3]) / 1e6
  if (row.status === 'ok') {
    row.wrong = wrongFields(task, extractAnswer(finalText), task.gold(world))
    row.correct = row.wrong.length === 0
  }
  return { row, messages, calls }
}

const jobs = arms.flatMap((arm) => tasks.flatMap((task) => Array.from({ length: REPS }, (_, rep) => ({ arm, task, rep }))))
// Arms are interleaved so that none of them runs at a different time of day than the others.
jobs.sort((a, b) => a.rep - b.rep || a.task.id.localeCompare(b.task.id) || a.arm.localeCompare(b.arm))
mkdirSync(OUT, { recursive: true })
let next = 0
let spent = 0
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let job = jobs[next++]; job; job = jobs[next++]) {
      const file = `${OUT}/${job.arm}.${job.task.id}.${job.rep}.json`
      if (existsSync(file) && (JSON.parse(readFileSync(file, 'utf8')) as { row: Row }).row.status !== 'api_error') continue
      const r = await episode(job.arm, job.task, job.rep)
      writeFileSync(file, JSON.stringify({ ...r, effort: EFFORT, gold: job.task.gold(world), prompt: job.task.prompt(world) }, null, 1))
      spent += r.row.costUsd
      const w = r.row
      console.log(`${w.arm.padEnd(8)}${w.task.padEnd(28)}#${w.rep} ${w.status === 'ok' ? (w.correct ? 'pass' : 'FAIL ' + w.wrong.join(',')) : w.status + ' ' + (w.detail ?? '')}  trips ${w.roundTrips}  $${w.costUsd.toFixed(3)}  (total $${spent.toFixed(2)})`)
    }
  }),
)
