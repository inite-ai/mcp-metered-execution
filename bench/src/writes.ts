/**
 * Three tasks that change something: each asks for payment reminders on a set of invoices. They are
 * graded on what was sent, not on what the model says: the reminders that went out must be exactly
 * the expected invoices, each once.
 *
 * Every reminder needs a person's approval, and the harness grants every approval it is asked for.
 * What differs between the arms is how often it is asked: once per direct `send_reminder` call, and
 * once per program for the whole list of calls that program prepared (reference/src/prepared.ts).
 */
import { TODAY, type World } from './data.ts'
import type { Task } from './tasks.ts'

export interface WriteTask extends Task {
  kind: 'write'
  /** The invoices a reminder must go out for. */
  targets: (w: World) => string[]
}

const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000)
const overdue = (w: World, keep: (customerId: string) => boolean) => w.invoices.filter((i) => i.status === 'overdue' && keep(i.customerId))
const customer = (w: World, id: string) => w.customers.find((c) => c.id === id)!
/** The customer with the most overdue invoices: one subject, several writes. */
const worst = (w: World) => {
  const n = new Map<string, number>()
  for (const i of overdue(w, () => true)) n.set(i.customerId, (n.get(i.customerId) ?? 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0]
}
const END = 'When you are done, answer with key "sent": the number of reminders that went out.'
const task = (t: Omit<WriteTask, 'kind' | 'gold' | 'fields'>): WriteTask => ({ ...t, kind: 'write', gold: (w) => ({ sent: t.targets(w).length }), fields: { sent: { tolerance: 0 } } })

export const WRITE_TASKS: WriteTask[] = [
  task({
    id: 'w01_one_customer',
    calls: (w) => 1 + overdue(w, (c) => c === worst(w)).length,
    prompt: (w) => `Send a payment reminder for every overdue invoice of customer ${worst(w)}. ${END}`,
    variants: [
      (w) => `Customer ${worst(w)} has invoices that are overdue. Each of them should get a payment reminder. ${END}`,
      (w) => `Go through the invoices of ${worst(w)} and remind them about every one that is overdue. ${END}`,
    ],
    targets: (w) => overdue(w, (c) => c === worst(w)).map((i) => i.id),
  }),
  task({
    id: 'w02_japan',
    calls: (w) => 1 + w.customers.filter((c) => c.country === 'JP').length + overdue(w, (c) => customer(w, c).country === 'JP').length,
    prompt: () => `Send a payment reminder for every overdue invoice of every customer in Japan (JP). ${END}`,
    variants: [
      () => `All customers in Japan (JP) with overdue invoices should be reminded: one payment reminder per overdue invoice. ${END}`,
      () => `We are chasing late payments in Japan (JP). Remind about each overdue invoice of each customer there. ${END}`,
    ],
    targets: (w) => overdue(w, (c) => customer(w, c).country === 'JP').map((i) => i.id),
  }),
  task({
    id: 'w03_enterprise_60_days',
    calls: (w) => 1 + w.customers.filter((c) => c.segment === 'enterprise').length + WRITE_TASKS[2]!.targets(w).length,
    prompt: () => `Send a payment reminder for every overdue invoice of an enterprise customer whose due date is more than 60 days before today. Leave the other overdue invoices alone. ${END}`,
    variants: [
      () => `Enterprise customers only: remind about the overdue invoices that have been due for more than 60 days as of today, and no others. ${END}`,
      () => `Among enterprise customers, find overdue invoices whose due date lies more than 60 days in the past (counting from today) and send a payment reminder for each. Do not remind about anything else. ${END}`,
    ],
    targets: (w) => overdue(w, (c) => customer(w, c).segment === 'enterprise').filter((i) => days(TODAY, i.dueDate) > 60).map((i) => i.id),
  }),
]

/** What went wrong with what was sent; empty when exactly the expected reminders went out, each once. */
export function wrongSends(sent: string[], targets: string[]): string[] {
  const want = new Set(targets)
  const got = new Set(sent)
  const missing = targets.filter((t) => !got.has(t)).length
  const extra = [...got].filter((s) => !want.has(s)).length
  const twice = sent.length - got.size
  return [...(missing ? [`missing ${missing}`] : []), ...(extra ? [`extra ${extra}`] : []), ...(twice ? [`sent twice ${twice}`] : [])]
}

/** Reference programs: they read, prepare, and return how many they prepared. The model never sees them. */
const PRELUDE = `
const sc = async (tools, name, args) => (await tools.call(name, args)).structuredContent
const all = async (tools, name, args, key) => { const out = []; let cursor; do { const p = await sc(tools, name, cursor ? { ...args, cursor } : args); out.push(...p[key]); cursor = p.nextCursor } while (cursor); return out }
const remind = async (tools, invoices) => { for (const i of invoices) await tools.prepare('send_reminder', { invoiceId: i.id }); return { sent: invoices.length } }
`
export const WRITE_SOLUTIONS: Record<string, (w: World) => string> = {
  w01_one_customer: (w) => PRELUDE + `export default async ({ tools }) => remind(tools, (await sc(tools, 'list_invoices', { customerId: '${worst(w)}', status: 'overdue' })).invoices)`,
  w02_japan: () =>
    PRELUDE +
    `export default async ({ tools }) => { const out = []; for (const c of await all(tools, 'list_customers', { country: 'JP' }, 'customers')) out.push(...(await sc(tools, 'list_invoices', { customerId: c.id, status: 'overdue' })).invoices); return remind(tools, out) }`,
  w03_enterprise_60_days: () =>
    PRELUDE +
    `export default async ({ tools }) => { const out = []; for (const c of await all(tools, 'list_customers', { segment: 'enterprise' }, 'customers')) out.push(...(await sc(tools, 'list_invoices', { customerId: c.id, status: 'overdue' })).invoices.filter((i) => (Date.parse('${TODAY}') - Date.parse(i.dueDate)) / 86400000 > 60)); return remind(tools, out) }`,
}
