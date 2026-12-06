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
for (const kind of ['lookup', 'fanout', 'reading'].filter((k) => rows.some((r) => r.kind === k))) {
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
if (rows.some((r) => r.kind === 'write')) {
  console.log('\n### Writes: what went out, and how often a person was asked\n')
  console.log('Correct means exactly the expected reminders went out, each once. Every approval asked for was granted. A direct call asks once per reminder; a program asks once for the list it prepared.\n')
  console.log(
    table(
      ['arm', 'correct', 'reminders sent', 'of them prepared by a program', 'times a person was asked', 'model round trips', 'cost, USD'],
      ARM_ORDER.map((arm) => {
        const g = rows.filter((r) => r.arm === arm && r.status === 'ok')
        const all = rows.filter((r) => r.arm === arm)
        return [arm, `${g.filter((r) => r.correct).length}/${all.length}`, ...[g.map((r) => r.sent ?? 0), g.map((r) => r.prepared ?? 0), g.map((r) => r.approvals ?? 0), g.map((r) => r.roundTrips)].map((xs) => mean(xs).toFixed(1)), mean(g.map((r) => r.costUsd)).toFixed(4)]
      }),
    ),
  )
}

// --- What a run with more than one wording, or with tool latency, adds -------------------------

const templates = [...new Set(rows.map((r) => r.template ?? 0))].sort()
if (templates.length > 1) {
  console.log('\n### Correct by wording of the question\n')
  console.log('The same twelve questions in each wording. The last column is the worst wording: the figure to quote.\n')
  console.log(
    table(
      ['arm', ...templates.map((t) => `wording ${t}`), 'worst'],
      ARM_ORDER.map((arm) => {
        const per = templates.map((t) => {
          const g = rows.filter((r) => r.arm === arm && (r.template ?? 0) === t)
          return { ok: g.filter((r) => r.status === 'ok' && r.correct).length, n: g.length }
        })
        const worst = per.reduce((a, b) => (b.n && b.ok / b.n < a.ok / a.n ? b : a))
        return [arm, ...per.map((p) => `${p.ok}/${p.n}`), `${worst.ok}/${worst.n}`]
      }),
    ),
  )
}

/**
 * Paired by case: a case is one question in one wording. Each arm is compared with `search` on the
 * same case, so a difference is not an effect of which questions an arm happened to get right.
 */
{
  const cases = [...new Set(rows.map((r) => `${r.task}|${r.template ?? 0}`))].sort()
  const of = (arm: string, c: string) => rows.filter((r) => r.arm === arm && `${r.task}|${r.template ?? 0}` === c && r.status === 'ok')
  const rate = (g: Row[]) => (g.length ? g.filter((r) => r.correct).length / g.length : NaN)
  // A seeded generator, so that the interval printed for a set of episodes is always the same.
  let seed = 20261206
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 2 ** 32)
  const interval = (xs: number[]) => {
    const means = Array.from({ length: 2000 }, () => mean(xs.map(() => xs[Math.floor(rand() * xs.length)]!))).sort((a, b) => a - b)
    return [means[50]!, means[1949]!]
  }
  console.log('\n### Each arm against tool search, case by case\n')
  console.log(`${cases.length} cases (a question in one wording). Success difference in percentage points; cost as a ratio of means per case. Intervals are 95% by bootstrap over cases.\n`)
  console.log(
    table(
      ['arm', 'cases better', 'cases worse', 'success difference, pp', 'cost, × search (median case)', 'cost ratio, 95%'],
      ARM_ORDER.filter((a) => a !== 'search').map((arm) => {
        const both = cases.filter((c) => of(arm, c).length && of('search', c).length)
        const diff = both.map((c) => 100 * (rate(of(arm, c)) - rate(of('search', c))))
        const ratio = both.map((c) => mean(of(arm, c).map((r) => r.costUsd)) / mean(of('search', c).map((r) => r.costUsd))).sort((a, b) => a - b)
        const [dLo, dHi] = interval(diff)
        const [rLo, rHi] = interval(ratio.map(Math.log)).map(Math.exp)
        return [
          arm,
          String(diff.filter((d) => d > 0).length),
          String(diff.filter((d) => d < 0).length),
          `${mean(diff).toFixed(1)} (${dLo!.toFixed(1)} to ${dHi!.toFixed(1)})`,
          ratio[Math.floor(ratio.length / 2)]!.toFixed(2),
          `${rLo!.toFixed(2)} to ${rHi!.toFixed(2)} (geometric mean)`,
        ]
      }),
    ),
  )
}

if (rows.some((r) => (r.latencyMs ?? 0) > 0)) {
  console.log(`\n### With tools that take ${rows[0]!.latencyMs} ms a call\n`)
  console.log(
    table(
      ['arm', 'model time, s', 'waiting for tools, s', 'together, s'],
      ARM_ORDER.map((arm) => {
        const g = rows.filter((r) => r.arm === arm && r.status === 'ok')
        const m = mean(g.map((r) => r.modelMs)) / 1000
        const t = mean(g.map((r) => r.toolMs ?? 0)) / 1000
        return [arm, m.toFixed(1), t.toFixed(1), (m + t).toFixed(1)]
      }),
    ),
  )
}

const bad = rows.filter((r) => r.status !== 'ok' || !r.correct)
if (bad.length) {
  console.log('\n### Episodes that were wrong or did not finish\n')
  for (const r of bad) console.log(`- ${r.arm} ${r.task} #${r.rep}: ${r.status === 'ok' ? 'wrong ' + r.wrong.join(', ') : r.status + ' ' + (r.detail ?? '')}`)
}
