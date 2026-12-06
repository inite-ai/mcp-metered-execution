/**
 * Runs every (arm, task, repetition) once and writes one JSON file per episode with the full
 * conversation, plus the row the report is built from. Finished episodes are skipped on a rerun.
 *
 *   ANTHROPIC_API_KEY=... npx tsx src/run.ts [--model claude-opus-5-5] [--reps 3] [--arms direct,search] [--tasks t01,t05] [--out results/x]
 *
 * What a run can vary, each with the published run as its default:
 *   --templates 0,1,2   which wordings of each question (0 is the published one)
 *   --distractors 40    how many unrelated tools surround the six real ones (0 to 200)
 *   --latency 0         milliseconds every tool call takes, direct or inside a program
 *   --cache on          `off` sends no cache_control, so every request is priced as fresh input
 *   --suite writes      the three tasks that send reminders (src/writes.ts) in place of the twelve questions
 *   --dry               print the episodes that would run and the size of the tool definitions, and call no model
 */
import Anthropic from '@anthropic-ai/sdk'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { ARMS, PROGRAM_TOOL, SYSTEM, SYSTEM_WRITES, toolsFor, type Arm } from './arms.ts'
import { ALL_DISTRACTORS, distractors } from './catalog.ts'
import { buildWorld } from './data.ts'
import { executorFor } from './executor.ts'
import { TASKS, extractAnswer, promptOf, wrongFields, type Task } from './tasks.ts'
import { WRITE_TASKS, wrongSends, type WriteTask } from './writes.ts'

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf('--' + name)
  return i > 0 ? process.argv[i + 1]! : fallback
}
const MODEL = arg('model', 'claude-opus-5-5')
const EFFORT = arg('effort', 'medium') as 'low' | 'medium' | 'high'
const REPS = Number(arg('reps', '3'))
const WRITES = arg('suite', 'questions') === 'writes'
const OUT = arg('out', `results/${MODEL}${WRITES ? '-writes' : ''}`)
const arms = arg('arms', ARMS.join(',')).split(',') as Arm[]
const tasks = (WRITES ? WRITE_TASKS : TASKS).filter((t) => arg('tasks', '').split(',').some((p) => t.id.startsWith(p)))
const MAX_ROUND_TRIPS = 60
const MAX_EPISODE_MS = 15 * 60_000
const CONCURRENCY = Number(arg('concurrency', '4'))
const TEMPLATES = arg('templates', '0').split(',').map(Number)
const AROUND = distractors(Number(arg('distractors', '40')))
const LATENCY_MS = Number(arg('latency', '0'))
const CACHE = arg('cache', 'on') !== 'off'
const DRY = process.argv.includes('--dry')
if (TEMPLATES.some((t) => ![0, 1, 2].includes(t))) throw new Error('--templates takes 0, 1 and 2')
if (AROUND.length !== Number(arg('distractors', '40'))) throw new Error('--distractors is at most ' + ALL_DISTRACTORS.length)

/** USD per million tokens: input, output, cache read, cache write (5-minute). */
const PRICES: Record<string, [number, number, number, number]> = {
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
}

const world = buildWorld()
const client = DRY ? (undefined as never) : new Anthropic({ maxRetries: 6 })

export interface Row {
  arm: Arm
  task: string
  kind: Task['kind']
  rep: number
  /** Which wording of the question: 0 is the published one. Absent in files of the first run. */
  template?: number
  /** Unrelated tools around the real ones, tool latency in ms, and whether prompt caching was on. Absent means 40, 0, on. */
  distractors?: number
  latencyMs?: number
  cache?: boolean
  /** Time spent waiting for tools, in the harness or inside programs. */
  toolMs?: number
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
  /** The write suite. How often a person was asked: once per direct write call, once per program that prepared calls. */
  approvals?: number
  /** Reminders that went out, and how many of them a program had prepared. */
  sent?: number
  prepared?: number
}

async function episode(arm: Arm, task: Task, rep: number, template: number): Promise<{ row: Row; messages: Anthropic.Messages.MessageParam[]; calls: unknown[] }> {
  const x = executorFor(world, AROUND, LATENCY_MS, WRITES)
  const tools = toolsFor(arm, x.defs, AROUND, WRITES)
  const messages: Anthropic.Messages.MessageParam[] = [{ role: 'user', content: promptOf(task, template, world) }]
  const calls: unknown[] = []
  const row: Row = {
    arm, task: task.id, kind: task.kind, rep, template, distractors: AROUND.length, latencyMs: LATENCY_MS, cache: CACHE, toolMs: 0, model: MODEL, status: 'ok', correct: false, wrong: Object.keys(task.fields),
    roundTrips: 0, firstPromptTokens: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costUsd: 0, modelMs: 0,
    directCalls: 0, programs: 0, programFailures: 0, nestedCalls: 0, searches: 0, toolResultChars: 0,
    ...(WRITES ? { approvals: 0, sent: 0, prepared: 0 } : {}),
  }
  const started = Date.now()
  let finalText = ''
  const answer = async (block: Anthropic.Messages.ToolUseBlock): Promise<Anthropic.Messages.ToolResultBlockParam> => {
    const input = (block.input ?? {}) as Record<string, unknown>
    let text: string
    let isError = false
    if (block.name === PROGRAM_TOOL && arm !== 'direct' && arm !== 'search') {
      row.programs++
      if (typeof input.program !== 'string') {
        text = 'Missing argument: program.'
        isError = true
      } else {
        const r = await x.run(input.program).catch((e: Error) => ({ rejected: e.message }))
        if ('rejected' in r) {
          text = 'Rejected before it ran: ' + r.rejected
          isError = true
          row.programFailures++
        } else {
          row.nestedCalls += r.receipt.usage.toolCalls ?? 0
          if (r.status !== 'completed') row.programFailures++
          // The person is shown the prepared calls of a finished program once, and says yes.
          const list = r.status === 'completed' ? (r.receipt.prepared ?? []) : []
          if (list.length) row.approvals = (row.approvals ?? 0) + 1
          const committed = (list.length ? await x.commit(r) : []).map((c, i) => ({ tool: c.tool, arguments: list[i]!.arguments, outcome: c.outcome }))
          row.prepared = (row.prepared ?? 0) + committed.length
          text = JSON.stringify({ status: r.status, output: r.output, error: r.error, usage: r.receipt.usage, ...(WRITES ? { committed } : {}) })
          calls.push({ program: input.program, status: r.status, usage: r.receipt.usage, error: r.error, ...(WRITES ? { committed } : {}) })
        }
      }
    } else {
      row.directCalls++
      if (block.name === 'send_reminder') row.approvals = (row.approvals ?? 0) + 1
      // Through the host map, so that a direct call waits the same latency as a call inside a program.
      const tool = x.host.get(block.name)
      const out = tool ? await tool.call(input, new AbortController().signal) : x.call(block.name, input)
      isError = out.isError === true
      text = (out.content as { text: string }[])[0]!.text
    }
    row.toolResultChars += text.length
    return { type: 'tool_result', tool_use_id: block.id, content: text, ...(isError ? { is_error: true } : {}) }
  }
  try {
    for (;;) {
      if (row.roundTrips >= MAX_ROUND_TRIPS) { row.status = 'round_trip_limit'; break }
      if (Date.now() - started > MAX_EPISODE_MS) { row.status = 'time_limit'; break }
      const t0 = Date.now()
      const res = await client.messages.create(
        { model: MODEL, max_tokens: 16000, system: WRITES ? SYSTEM_WRITES : SYSTEM, tools, messages, ...(CACHE ? { cache_control: { type: 'ephemeral' as const } } : {}), output_config: { effort: EFFORT } },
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
      // The calls of one model turn run together, as a client that waits on a server would run them.
      const t1 = Date.now()
      const results: Anthropic.Messages.ToolResultBlockParam[] = await Promise.all(
        res.content.flatMap((block) => (block.type === 'tool_use' ? [answer(block)] : [])),
      )
      row.toolMs = (row.toolMs ?? 0) + (Date.now() - t1)
      messages.push({ role: 'user', content: results })
    }
  } catch (e) {
    row.status = 'api_error'
    row.detail = e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : String(e)
  }
  const p = PRICES[MODEL]
  if (p) row.costUsd = (row.inputTokens * p[0] + row.outputTokens * p[1] + row.cacheReadTokens * p[2] + row.cacheWriteTokens * p[3]) / 1e6
  if (row.status === 'ok') {
    // A write task is judged by what went out, whatever the model says about it.
    row.wrong = WRITES ? wrongSends(x.sent, (task as WriteTask).targets(world)) : wrongFields(task, extractAnswer(finalText), task.gold(world))
    row.sent = WRITES ? x.sent.length : undefined
    row.correct = row.wrong.length === 0
  }
  return { row, messages, calls }
}

const jobs = arms.flatMap((arm) => tasks.flatMap((task) => TEMPLATES.flatMap((template) => Array.from({ length: REPS }, (_, rep) => ({ arm, task, rep, template })))))
// Arms are interleaved so that none of them runs at a different time of day than the others.
jobs.sort((a, b) => a.rep - b.rep || a.template - b.template || a.task.id.localeCompare(b.task.id) || a.arm.localeCompare(b.arm))
/** Template 0 keeps the file name of the first run, so its episodes are found and skipped. */
const fileOf = (j: (typeof jobs)[number]) => OUT + '/' + j.arm + '.' + j.task.id + (j.template ? '.v' + j.template : '') + '.' + j.rep + '.json'
if (DRY) {
  const todo = jobs.filter((j) => !existsSync(fileOf(j)))
  const chars = (arm: Arm) => JSON.stringify(toolsFor(arm, executorFor(world, AROUND, 0, WRITES).defs, AROUND, WRITES)).length
  console.log(jobs.length + ' episodes, ' + todo.length + ' not yet run; ' + AROUND.length + ' unrelated tools, ' + LATENCY_MS + ' ms per tool call, cache ' + (CACHE ? 'on' : 'off') + ', templates ' + TEMPLATES.join(','))
  for (const arm of arms) console.log('  ' + arm.padEnd(8) + ' tool definitions sent: ' + chars(arm).toLocaleString('en-US') + ' chars')
  process.exit(0)
}
mkdirSync(OUT, { recursive: true })
let next = 0
let spent = 0
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let job = jobs[next++]; job; job = jobs[next++]) {
      const file = fileOf(job)
      if (existsSync(file) && (JSON.parse(readFileSync(file, 'utf8')) as { row: Row }).row.status !== 'api_error') continue
      const r = await episode(job.arm, job.task, job.rep, job.template)
      writeFileSync(file, JSON.stringify({ ...r, effort: EFFORT, gold: job.task.gold(world), prompt: promptOf(job.task, job.template, world) }, null, 1))
      spent += r.row.costUsd
      const w = r.row
      const verdict = w.status === 'ok' ? (w.correct ? 'pass' : 'FAIL ' + w.wrong.join(',')) : w.status + ' ' + (w.detail ?? '')
      console.log(w.arm.padEnd(8) + w.task.padEnd(28) + 'v' + job.template + ' #' + w.rep + ' ' + verdict + '  trips ' + w.roundTrips + '  $' + w.costUsd.toFixed(3) + '  (total $' + spent.toFixed(2) + ')')
    }
  }),
)
