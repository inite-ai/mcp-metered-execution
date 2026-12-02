/**
 * Reads the episode files of one run and prints the tables as Markdown.
 *   npx tsx src/report.ts results/claude-opus-5-5
 */
import { readFileSync, readdirSync } from 'node:fs'
import type { Row } from './run.ts'

const dir = process.argv[2]!
const rows = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => (JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { row: Row }).row)

const ARM_ORDER = ['direct', 'search', 'program', 'hybrid']
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const sd = (xs: number[]) => (xs.length > 1 ? Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2)) * (xs.length / (xs.length - 1))) : 0)
const n0 = (x: number) => Math.round(x).toLocaleString('en-US')
const table = (head: string[], body: string[][]) =>
  [`| ${head.join(' | ')} |`, `|${head.map((_, i) => (i ? '---:' : '---')).join('|')}|`, ...body.map((r) => `| ${r.join(' | ')} |`)].join('\n')

function summary(group: Row[]): string[] {
  const done = group.filter((r) => r.status === 'ok')
  const total = (r: Row) => r.inputTokens + r.cacheReadTokens + r.cacheWriteTokens + r.outputTokens
  return [
    `${done.filter((r) => r.correct).length}/${group.length}`,
    String(group.length - done.length),
    mean(done.map((r) => r.roundTrips)).toFixed(1),
    n0(mean(done.map((r) => r.firstPromptTokens))),
    n0(mean(done.map(total))),
    n0(mean(done.map((r) => r.outputTokens))),
    `${mean(done.map((r) => r.costUsd)).toFixed(4)} ± ${sd(done.map((r) => r.costUsd)).toFixed(4)}`,
    `${(mean(done.map((r) => r.modelMs)) / 1000).toFixed(1)} ± ${(sd(done.map((r) => r.modelMs)) / 1000).toFixed(1)}`,
  ]
}
const HEAD = ['correct', 'unfinished', 'model round trips', 'first prompt, tokens', 'tokens processed', 'output tokens', 'cost, USD (mean ± sd)', 'model time, s (mean ± sd)']

console.log(`Model ${rows[0]?.model}; ${rows.length} episodes.\n`)
console.log('### All tasks\n')
console.log(table(['arm', ...HEAD], ARM_ORDER.map((arm) => [arm, ...summary(rows.filter((r) => r.arm === arm))])))
for (const kind of ['lookup', 'fanout', 'reading']) {
  console.log(`\n### ${kind}\n`)
  console.log(table(['arm', ...HEAD], ARM_ORDER.map((arm) => [arm, ...summary(rows.filter((r) => r.arm === arm && r.kind === kind))])))
}
console.log('\n### Per task: correct of repetitions, mean cost in USD, mean model round trips\n')
const tasks = [...new Set(rows.map((r) => r.task))].sort()
console.log(
  table(
    ['task', ...ARM_ORDER],
    tasks.map((t) => [
      t,
      ...ARM_ORDER.map((arm) => {
        const g = rows.filter((r) => r.arm === arm && r.task === t)
        const done = g.filter((r) => r.status === 'ok')
        return `${done.filter((r) => r.correct).length}/${g.length} · $${mean(done.map((r) => r.costUsd)).toFixed(4)} · ${mean(done.map((r) => r.roundTrips)).toFixed(1)}`
      }),
    ]),
  ),
)
console.log('\n### What the model did\n')
console.log(
  table(
    ['arm', 'direct tool calls', 'programs run', 'programs that failed', 'calls made inside programs', 'tool searches', 'tool result characters into context'],
    ARM_ORDER.map((arm) => {
      const g = rows.filter((r) => r.arm === arm && r.status === 'ok')
      return [arm, ...[g.map((r) => r.directCalls), g.map((r) => r.programs), g.map((r) => r.programFailures), g.map((r) => r.nestedCalls), g.map((r) => r.searches), g.map((r) => r.toolResultChars)].map((xs) => mean(xs).toFixed(1))]
    }),
  ),
)
const bad = rows.filter((r) => r.status !== 'ok' || !r.correct)
if (bad.length) {
  console.log('\n### Episodes that were wrong or did not finish\n')
  for (const r of bad) console.log(`- ${r.arm} ${r.task} #${r.rep}: ${r.status === 'ok' ? 'wrong ' + r.wrong.join(', ') : r.status + ' ' + (r.detail ?? '')}`)
}
