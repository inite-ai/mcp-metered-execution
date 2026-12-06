/**
 * Twelve questions about the world in data.ts. Each has one right answer, computed here from the
 * data, and a check that compares field by field. Three kinds, so that the comparison is not
 * one-sided: `lookup` needs one or two calls, `fanout` needs many, `reading` needs the model to
 * read text that no filter can classify.
 */
import { TODAY, type World } from './data.ts'

type Field = 'exact' | 'set' | 'ordered' | { tolerance: number }
export interface Task {
  id: string
  kind: 'lookup' | 'fanout' | 'reading' | 'write'
  /** Nested calls a straightforward solution makes. */
  calls: (w: World) => number
  prompt: (w: World) => string
  /** The same question in other words, with the same answer keys. Template 0 is `prompt`. */
  variants: [(w: World) => string, (w: World) => string]
  gold: (w: World) => Record<string, unknown>
  fields: Record<string, Field>
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000)
const overdueOf = (w: World, customerId: string) => w.invoices.filter((i) => i.customerId === customerId && i.status === 'overdue')
const pages = (n: number) => Math.max(1, Math.ceil(n / 25))

/** A customer picked by a property, never by position alone, so the question has a definite subject. */
const pick = {
  any: (w: World) => w.customers[41]!,
  withTickets: (w: World) => w.customers.find((c) => w.tickets.filter((t) => t.customerId === c.id && t.status === 'open').length >= 2)!,
  withInvoices: (w: World) =>
    w.customers.find((c) => {
      const counts = w.invoices.filter((i) => i.customerId === c.id).map((i) => i.lineItems.length)
      return counts.length >= 5 && counts.filter((n) => n === Math.max(...counts)).length === 1
    })!,
  oneBillingAmongMany: (w: World) =>
    w.customers.find((c) => {
      const ts = w.tickets.filter((t) => t.customerId === c.id)
      return ts.length >= 4 && ts.filter((t) => t.category === 'billing').length === 1
    })!,
}

export const TASKS: Task[] = [
  {
    id: 't01_plan_and_mrr',
    kind: 'lookup',
    calls: () => 1,
    prompt: (w) => `What plan is customer ${pick.any(w).id} on, and what is its MRR? Answer with keys "plan" and "mrr".`,
    variants: [
      (w) => `I need two facts about customer ${pick.any(w).id}: which plan they are subscribed to and their monthly recurring revenue. Answer with keys "plan" and "mrr".`,
      (w) => `Look up ${pick.any(w).id}. Report the subscription plan and the MRR. Answer with keys "plan" and "mrr".`,
    ],
    gold: (w) => ({ plan: pick.any(w).plan, mrr: pick.any(w).mrr }),
    fields: { plan: 'exact', mrr: { tolerance: 0 } },
  },
  {
    id: 't02_invoice_due',
    kind: 'lookup',
    calls: () => 1,
    prompt: (w) => `When is invoice ${w.invoices[310]!.id} due, and what is its status? Answer with keys "dueDate" (YYYY-MM-DD) and "status".`,
    variants: [
      (w) => `For invoice ${w.invoices[310]!.id}, give me its due date and its current status. Answer with keys "dueDate" (YYYY-MM-DD) and "status".`,
      (w) => `Check invoice ${w.invoices[310]!.id}: by what date must it be paid, and is it paid, open or overdue? Answer with keys "dueDate" (YYYY-MM-DD) and "status".`,
    ],
    gold: (w) => ({ dueDate: w.invoices[310]!.dueDate, status: w.invoices[310]!.status }),
    fields: { dueDate: 'exact', status: 'exact' },
  },
  {
    id: 't03_open_tickets',
    kind: 'lookup',
    calls: () => 1,
    prompt: (w) => `How many open support tickets does customer ${pick.withTickets(w).id} have? Answer with key "count".`,
    variants: [
      (w) => `Count the support tickets of customer ${pick.withTickets(w).id} that are currently open. Answer with key "count".`,
      (w) => `Customer ${pick.withTickets(w).id}: how many of their support tickets have not been closed or resolved yet, that is, have status open? Answer with key "count".`,
    ],
    gold: (w) => ({ count: w.tickets.filter((t) => t.customerId === pick.withTickets(w).id && t.status === 'open').length }),
    fields: { count: { tolerance: 0 } },
  },
  {
    id: 't04_overdue_de',
    kind: 'fanout',
    calls: (w) => 1 + w.customers.filter((c) => c.country === 'DE').length,
    prompt: () => `What is the total amount of overdue invoices across all customers in Germany (DE), and how many overdue invoices is that? Answer with keys "total" (whole USD) and "invoices".`,
    variants: [
      () => `Take every customer whose country is DE. Add up the amounts of all their overdue invoices and count those invoices. Answer with keys "total" (whole USD) and "invoices".`,
      () => `How much money is overdue from our German customers (country code DE) in total, and across how many overdue invoices? Answer with keys "total" (whole USD) and "invoices".`,
    ],
    gold: (w) => {
      const overdue = w.customers.filter((c) => c.country === 'DE').flatMap((c) => overdueOf(w, c.id))
      return { total: sum(overdue.map((i) => i.amount)), invoices: overdue.length }
    },
    fields: { total: { tolerance: 0 }, invoices: { tolerance: 0 } },
  },
  {
    id: 't05_top5_smb_overdue',
    kind: 'fanout',
    calls: (w) => pages(w.customers.filter((c) => c.segment === 'smb').length) + w.customers.filter((c) => c.segment === 'smb').length,
    prompt: () =>
      `Which five customers in the smb segment have the highest total amount of overdue invoices? Answer with key "customers": their ids, highest total first. If two totals are equal, the smaller id comes first.`,
    variants: [
      () => `Rank the customers of the smb segment by the sum of their overdue invoice amounts and give me the top five. Answer with key "customers": their ids, highest total first. If two totals are equal, the smaller id comes first.`,
      () => `Among smb-segment customers, who owes us the most in overdue invoices? I want the five largest debtors. Answer with key "customers": their ids, highest total first. If two totals are equal, the smaller id comes first.`,
    ],
    gold: (w) => ({
      customers: w.customers
        .filter((c) => c.segment === 'smb')
        .map((c) => ({ id: c.id, total: sum(overdueOf(w, c.id).map((i) => i.amount)) }))
        .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id))
        .slice(0, 5)
        .map((c) => c.id),
    }),
    fields: { customers: 'ordered' },
  },
  {
    id: 't06_customers_per_country',
    kind: 'fanout',
    calls: (w) => pages(w.customers.length),
    prompt: () => `How many customers are there in each country? Answer with one key per two-letter country code that has customers, each a count.`,
    variants: [
      () => `Break the customer base down by country: for each country, the number of customers. Answer with one key per two-letter country code that has customers, each a count.`,
      () => `Give me a count of customers for every country we have customers in. Answer with one key per two-letter country code that has customers, each a count.`,
    ],
    gold: (w) => {
      const out: Record<string, number> = {}
      for (const c of w.customers) out[c.country] = (out[c.country] ?? 0) + 1
      return out
    },
    fields: { DE: { tolerance: 0 }, FR: { tolerance: 0 }, JP: { tolerance: 0 }, US: { tolerance: 0 }, BR: { tolerance: 0 }, GB: { tolerance: 0 } },
  },
  {
    id: 't07_urgent_open_scale',
    kind: 'fanout',
    calls: (w) => {
      const ts = w.tickets.filter((t) => t.status === 'open' && t.priority === 'urgent')
      return pages(ts.length) + new Set(ts.map((t) => t.customerId)).size
    },
    prompt: () => `Which open tickets with urgent priority belong to customers on the scale plan? Answer with key "tickets": the ticket ids, in any order.`,
    variants: [
      () => `Find the tickets that are open, have priority urgent, and whose customer is on the scale plan. Answer with key "tickets": the ticket ids, in any order.`,
      () => `Our scale-plan customers: which of their support tickets are both still open and marked urgent? Answer with key "tickets": the ticket ids, in any order.`,
    ],
    gold: (w) => {
      const plan = new Map(w.customers.map((c) => [c.id, c.plan]))
      return { tickets: w.tickets.filter((t) => t.status === 'open' && t.priority === 'urgent' && plan.get(t.customerId) === 'scale').map((t) => t.id) }
    },
    fields: { tickets: 'set' },
  },
  {
    id: 't08_most_line_items',
    kind: 'fanout',
    calls: (w) => 1 + w.invoices.filter((i) => i.customerId === pick.withInvoices(w).id).length,
    prompt: (w) => `Which invoice of customer ${pick.withInvoices(w).id} has the most line items, and what is its amount? Answer with keys "invoiceId" and "amount".`,
    variants: [
      (w) => `Among the invoices of customer ${pick.withInvoices(w).id}, find the one with the largest number of line items and tell me its amount. Answer with keys "invoiceId" and "amount".`,
      (w) => `Customer ${pick.withInvoices(w).id} has several invoices. One of them lists more line items than any other. Which, and for what amount? Answer with keys "invoiceId" and "amount".`,
    ],
    gold: (w) => {
      const best = w.invoices.filter((i) => i.customerId === pick.withInvoices(w).id).sort((a, b) => b.lineItems.length - a.lineItems.length)[0]!
      return { invoiceId: best.id, amount: best.amount }
    },
    fields: { invoiceId: 'exact', amount: { tolerance: 0 } },
  },
  {
    id: 't09_days_to_pay_fr',
    kind: 'fanout',
    calls: (w) => 1 + w.customers.filter((c) => c.segment === 'mid' && c.country === 'FR').length,
    prompt: () =>
      `For the paid invoices of mid-segment customers in France (FR): on average, how many days after the due date were they paid? Count an invoice paid early as a negative number of days. Answer with keys "invoices" (how many paid invoices) and "avgDays" (rounded to one decimal).`,
    variants: [
      () => `Consider customers in the mid segment whose country is FR, and only their invoices with status paid. For each, take the paid date minus the due date in days (negative when paid early). How many such invoices are there and what is the mean of those day counts? Answer with keys "invoices" (how many paid invoices) and "avgDays" (rounded to one decimal).`,
      () => `How late do our French (FR) mid-segment customers pay? Over all of their paid invoices, compute the average number of days between the due date and the day of payment; an invoice paid before its due date counts as a negative number of days. Answer with keys "invoices" (how many paid invoices) and "avgDays" (rounded to one decimal).`,
    ],
    gold: (w) => {
      const paid = w.customers
        .filter((c) => c.segment === 'mid' && c.country === 'FR')
        .flatMap((c) => w.invoices.filter((i) => i.customerId === c.id && i.status === 'paid'))
      return { invoices: paid.length, avgDays: Math.round((sum(paid.map((i) => days(i.paidDate!, i.dueDate))) / paid.length) * 10) / 10 }
    },
    fields: { invoices: { tolerance: 0 }, avgDays: { tolerance: 0.051 } },
  },
  {
    id: 't10_jp_two_overdue',
    kind: 'fanout',
    calls: (w) => pages(w.customers.filter((c) => c.country === 'JP').length) + w.customers.filter((c) => c.country === 'JP').length,
    prompt: () => `Which customers in Japan (JP) have two or more overdue invoices? Answer with key "customers": their ids, in any order.`,
    variants: [
      () => `List the customers with country JP that have at least two invoices in status overdue. Answer with key "customers": their ids, in any order.`,
      () => `Of our Japanese customers (JP), which ones are behind on more than one invoice, that is, have two or more overdue invoices? Answer with key "customers": their ids, in any order.`,
    ],
    gold: (w) => ({ customers: w.customers.filter((c) => c.country === 'JP' && overdueOf(w, c.id).length >= 2).map((c) => c.id) }),
    fields: { customers: 'set' },
  },
  {
    id: 't11_mrr_by_segment',
    kind: 'fanout',
    calls: (w) => pages(w.customers.length) + w.customers.length,
    prompt: () => `What is the total MRR of each customer segment? Answer with keys "smb", "mid" and "enterprise" (whole USD).`,
    variants: [
      () => `Sum the MRR of all customers separately for each segment. Answer with keys "smb", "mid" and "enterprise" (whole USD).`,
      () => `How much monthly recurring revenue does each of our three customer segments bring in, in total? Answer with keys "smb", "mid" and "enterprise" (whole USD).`,
    ],
    gold: (w) => {
      const of = (s: string) => sum(w.customers.filter((c) => c.segment === s).map((c) => c.mrr))
      return { smb: of('smb'), mid: of('mid'), enterprise: of('enterprise') }
    },
    fields: { smb: { tolerance: 0 }, mid: { tolerance: 0 }, enterprise: { tolerance: 0 } },
  },
  {
    id: 't12_billing_complaint',
    kind: 'reading',
    calls: (w) => 1 + w.tickets.filter((t) => t.customerId === pick.oneBillingAmongMany(w).id).length,
    prompt: (w) =>
      `One of the support tickets of customer ${pick.oneBillingAmongMany(w).id} is a complaint about being charged the wrong amount. Which one? Answer with key "ticketId".`,
    variants: [
      (w) =>
      `Customer ${pick.oneBillingAmongMany(w).id} has several support tickets. In exactly one of them the customer says the amount they were billed is wrong. Find it. Answer with key "ticketId".`,
      (w) =>
      `Read the support tickets of customer ${pick.oneBillingAmongMany(w).id} and tell me which one is about an incorrect charge. Answer with key "ticketId".`,
    ],
    gold: (w) => ({ ticketId: w.tickets.find((t) => t.customerId === pick.oneBillingAmongMany(w).id && t.category === 'billing')!.id }),
    fields: { ticketId: 'exact' },
  },
]

/** The question of a task in one of its three wordings. */
export const promptOf = (task: Task, template: number, w: World): string => (template === 0 ? task.prompt(w) : task.variants[template - 1]!(w))

export { TODAY }

const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined)
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]).map((s) => s.trim()) : undefined)

/** Field by field. Returns the names of the fields that are wrong or missing; empty means correct. */
export function wrongFields(task: Task, answer: unknown, gold: Record<string, unknown>): string[] {
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) return Object.keys(task.fields)
  const a = answer as Record<string, unknown>
  return Object.entries(task.fields)
    .filter(([key, field]) => {
      const got = a[key]
      const want = gold[key]
      if (field === 'exact') return !(typeof got === 'string' && got.trim().toLowerCase() === String(want).toLowerCase())
      if (field === 'set' || field === 'ordered') {
        const g = strings(got)
        const w = want as string[]
        if (!g || g.length !== w.length) return true
        return field === 'ordered' ? g.some((x, i) => x !== w[i]) : [...g].sort().join() !== [...w].sort().join()
      }
      const n = num(got)
      return n === undefined || Math.abs(n - (want as number)) > field.tolerance
    })
    .map(([key]) => key)
}

/** The last JSON object in the text: a fenced block if there is one, else the last balanced braces. */
export function extractAnswer(text: string): unknown {
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]!)
  for (const candidate of fenced.reverse()) {
    try {
      return JSON.parse(candidate)
    } catch {}
  }
  for (let end = text.lastIndexOf('}'); end >= 0; end = text.lastIndexOf('}', end - 1)) {
    let depth = 0
    for (let i = end; i >= 0; i--) {
      if (text[i] === '}') depth++
      else if (text[i] === '{' && --depth === 0) {
        try {
          return JSON.parse(text.slice(i, end + 1))
        } catch {}
        break
      }
    }
  }
  return undefined
}
