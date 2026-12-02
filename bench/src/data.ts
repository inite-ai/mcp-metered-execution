/**
 * The world the tasks are about: a seeded, synthetic customer dataset and six read-only tools over it.
 * Synthetic on purpose: nothing here can be answered from a model's memory, the gold answers are
 * computed from the same data, and every run sees the same world.
 */
import type { HostTool, ToolResult } from '../../reference/src/engine.ts'

export const TODAY = '2026-11-01'
export const PAGE = 25

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Segment = 'smb' | 'mid' | 'enterprise'
export interface Customer {
  id: string
  name: string
  segment: Segment
  country: string
  plan: 'starter' | 'growth' | 'scale'
  mrr: number
  owner: string
  signupDate: string
  notes: string
}
export interface Invoice {
  id: string
  customerId: string
  amount: number
  status: 'paid' | 'open' | 'overdue'
  dueDate: string
  paidDate: string | null
  lineItems: { sku: string; qty: number; unitPrice: number }[]
}
export interface Ticket {
  id: string
  customerId: string
  subject: string
  body: string
  priority: 'low' | 'normal' | 'urgent'
  status: 'open' | 'closed'
  createdAt: string
  /** Never returned by a tool: the tasks ask the reader to work it out from the body. */
  category: 'billing' | 'bug' | 'feature' | 'access'
}
export interface World {
  customers: Customer[]
  invoices: Invoice[]
  tickets: Ticket[]
}

const SYL = ['ka', 'ro', 'mi', 'ten', 'vo', 'lu', 'sha', 'bri', 'no', 'del', 'ar', 'qui', 'zo', 'pel', 'ham', 'ist', 'ur', 'ne', 'tav', 'ol']
const SUFFIX = ['Labs', 'Works', 'Group', 'Systems', 'Logistics', 'Studio', 'Foods', 'Health', 'Freight', 'Media']
const OWNERS = ['Ines Ortega', 'Tomasz Wrona', 'Aiko Mori', 'Leila Haddad', 'Jonas Brandt', 'Priya Nair', 'Caio Mendes', 'Elin Strand']
const COUNTRIES = ['DE', 'FR', 'JP', 'US', 'BR', 'GB']
const SKUS = ['SEAT', 'API-1M', 'STORAGE-100', 'SSO', 'SUPPORT-PLUS', 'AUDIT-LOG', 'SANDBOX', 'ONBOARDING']
const NOTE_BITS = [
  'Prefers contact by email and asks for a written summary after every call.',
  'Procurement requires a purchase order number on each document we send.',
  'Renewal was discussed at the last review; the champion moved teams since.',
  'Runs a staging environment on a separate workspace that is not billed.',
  'Asked twice about data residency and was sent the standard answer.',
  'Finance contact changes at the start of each quarter.',
  'Had an incident last spring and has been cautious about upgrades since.',
  'Uses the export feature weekly for a report that goes to their board.',
]
const BODIES: Record<Ticket['category'], string[]> = {
  billing: [
    'We were charged twice this month and the total on our card statement does not match the plan we signed up for. Please correct it and send a corrected document.',
    'The amount taken from our account is higher than last month although nothing changed on our side. Can someone explain the difference and refund what is not owed?',
  ],
  bug: [
    'Since yesterday the export stops halfway and the file we receive is cut off after a few thousand rows. It happens on every attempt.',
    'The dashboard shows yesterday twice and skips today. Reloading does not help and two colleagues see the same thing.',
  ],
  feature: [
    'It would help us a lot if reports could be scheduled for a time of day we choose. Is that planned?',
    'Could the list view remember which columns we hid? We set it up again every morning.',
  ],
  access: [
    'A new colleague cannot sign in although the invitation was accepted. The page returns to the sign-in form every time.',
    'Our administrator left the company and nobody else can add people to the workspace. How do we move that role?',
  ],
}
const SUBJECTS = ['Question from our team', 'Need help with this', 'Following up', 'Something we noticed', 'Request']

const pad = (n: number, w: number) => String(n).padStart(w, '0')
const DAY = 86_400_000
const dayOffset = (iso: string, days: number) => new Date(Date.parse(iso + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10)

export function buildWorld(seed = 20261101): World {
  const r = mulberry32(seed)
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1))
  const customers: Customer[] = []
  const invoices: Invoice[] = []
  const tickets: Ticket[] = []
  const used = new Set<string>()
  for (let i = 1; i <= 120; i++) {
    let name: string
    do {
      const stem = pick(SYL) + pick(SYL) + (r() < 0.4 ? pick(SYL) : '')
      name = stem[0]!.toUpperCase() + stem.slice(1) + ' ' + pick(SUFFIX)
    } while (used.has(name))
    used.add(name)
    const s = r()
    const segment: Segment = s < 0.6 ? 'smb' : s < 0.85 ? 'mid' : 'enterprise'
    const plan = segment === 'enterprise' ? (r() < 0.7 ? 'scale' : 'growth') : segment === 'mid' ? pick(['growth', 'growth', 'scale', 'starter'] as const) : pick(['starter', 'starter', 'growth'] as const)
    const customer: Customer = {
      id: 'C-' + pad(i, 4),
      name,
      segment,
      country: pick(COUNTRIES),
      plan,
      mrr: segment === 'enterprise' ? int(4000, 20000) : segment === 'mid' ? int(800, 4000) : int(50, 800),
      owner: pick(OWNERS),
      signupDate: dayOffset(TODAY, -int(60, 1500)),
      notes: [pick(NOTE_BITS), pick(NOTE_BITS), pick(NOTE_BITS)].join(' '),
    }
    customers.push(customer)
    for (let k = int(2, 8); k > 0; k--) {
      const lineItems = Array.from({ length: int(1, 6) }, () => ({ sku: pick(SKUS), qty: int(1, 20), unitPrice: int(5, 400) }))
      const dueDate = dayOffset(TODAY, -int(-20, 300))
      const due = Date.parse(dueDate) < Date.parse(TODAY)
      const p = r()
      const status: Invoice['status'] = !due ? (p < 0.25 ? 'paid' : 'open') : p < 0.68 ? 'paid' : 'overdue'
      invoices.push({
        id: 'INV-' + pad(invoices.length + 1, 5),
        customerId: customer.id,
        amount: lineItems.reduce((n, l) => n + l.qty * l.unitPrice, 0),
        status,
        dueDate,
        // Never after today: a payment dated in the future reads as a data error, and a careful reader leaves it out.
        paidDate: status === 'paid' ? [dayOffset(dueDate, int(-12, 25)), TODAY].sort()[0]! : null,
        lineItems,
      })
    }
    for (let k = int(0, 5); k > 0; k--) {
      const category = pick(['billing', 'bug', 'bug', 'feature', 'access'] as const)
      tickets.push({
        id: 'T-' + pad(tickets.length + 1, 4),
        customerId: customer.id,
        subject: pick(SUBJECTS),
        body: pick(BODIES[category]),
        priority: pick(['low', 'normal', 'normal', 'urgent'] as const),
        status: r() < 0.45 ? 'open' : 'closed',
        createdAt: dayOffset(TODAY, -int(0, 200)),
        category,
      })
    }
  }
  return { customers, invoices, tickets }
}

export interface ToolDef {
  name: string
  description: string
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false }
}

type Args = Record<string, unknown>
const ok = (data: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data })
const fail = (message: string): ToolResult => ({ isError: true, content: [{ type: 'text', text: message }], structuredContent: { error: message } })

function page<T>(rows: T[], cursor: unknown) {
  const from = cursor === undefined || cursor === null ? 0 : Number(cursor)
  if (!Number.isInteger(from) || from < 0) return null
  return { rows: rows.slice(from, from + PAGE), nextCursor: from + PAGE < rows.length ? String(from + PAGE) : null, total: rows.length }
}

/** The tools, as definitions a model reads and as functions a harness or a program calls. */
export function buildTools(world: World): { defs: ToolDef[]; call: (name: string, args: Args) => ToolResult; host: Map<string, HostTool> } {
  const byId = new Map(world.customers.map((c) => [c.id, c]))
  const str = (description: string) => ({ type: 'string', description })
  const impl: Record<string, { def: Omit<ToolDef, 'name'>; run: (a: Args) => ToolResult }> = {
    list_customers: {
      def: {
        description: `List customers, ${PAGE} per page, ordered by id. Optional filters must all hold. Returns {customers: [{id, name, country}], nextCursor: string|null, total}. Pass nextCursor back as cursor for the next page. Segment, plan and MRR are on get_customer only.`,
        input_schema: {
          type: 'object',
          properties: { segment: { type: 'string', enum: ['smb', 'mid', 'enterprise'] }, country: str('Two-letter code, e.g. DE'), cursor: str('nextCursor of the previous page') },
          additionalProperties: false,
        },
      },
      run: (a) => {
        const rows = world.customers.filter((c) => (a.segment === undefined || c.segment === a.segment) && (a.country === undefined || c.country === a.country))
        const p = page(rows, a.cursor)
        if (!p) return fail('Invalid cursor.')
        return ok({ customers: p.rows.map((c) => ({ id: c.id, name: c.name, country: c.country })), nextCursor: p.nextCursor, total: p.total })
      },
    },
    get_customer: {
      def: {
        description: 'One customer by id. Returns {id, name, segment, country, plan, mrr, owner, signupDate, notes}. mrr is monthly recurring revenue in whole USD.',
        input_schema: { type: 'object', properties: { id: str('Customer id, e.g. C-0042') }, required: ['id'], additionalProperties: false },
      },
      run: (a) => {
        const c = byId.get(String(a.id))
        return c ? ok(c) : fail(`No customer ${String(a.id)}.`)
      },
    },
    list_invoices: {
      def: {
        description: 'All invoices of one customer, ordered by id. Returns {invoices: [{id, amount, status, dueDate, paidDate}]}. amount is whole USD; status is paid, open or overdue; dates are YYYY-MM-DD; paidDate is null unless paid.',
        input_schema: {
          type: 'object',
          properties: { customerId: str('Customer id'), status: { type: 'string', enum: ['paid', 'open', 'overdue'] } },
          required: ['customerId'],
          additionalProperties: false,
        },
      },
      run: (a) => {
        if (!byId.has(String(a.customerId))) return fail(`No customer ${String(a.customerId)}.`)
        const rows = world.invoices.filter((i) => i.customerId === a.customerId && (a.status === undefined || i.status === a.status))
        return ok({ invoices: rows.map(({ id, amount, status, dueDate, paidDate }) => ({ id, amount, status, dueDate, paidDate })) })
      },
    },
    get_invoice: {
      def: {
        description: 'One invoice by id, with its line items. Returns {id, customerId, amount, status, dueDate, paidDate, lineItems: [{sku, qty, unitPrice}]}.',
        input_schema: { type: 'object', properties: { id: str('Invoice id, e.g. INV-00042') }, required: ['id'], additionalProperties: false },
      },
      run: (a) => {
        const i = world.invoices.find((x) => x.id === a.id)
        return i ? ok(i) : fail(`No invoice ${String(a.id)}.`)
      },
    },
    list_tickets: {
      def: {
        description: `List support tickets, ${PAGE} per page, ordered by id. Optional filters must all hold. Returns {tickets: [{id, customerId, subject, priority, status, createdAt}], nextCursor: string|null, total}. The text of a ticket is on get_ticket only.`,
        input_schema: {
          type: 'object',
          properties: {
            customerId: str('Customer id'),
            status: { type: 'string', enum: ['open', 'closed'] },
            priority: { type: 'string', enum: ['low', 'normal', 'urgent'] },
            cursor: str('nextCursor of the previous page'),
          },
          additionalProperties: false,
        },
      },
      run: (a) => {
        const rows = world.tickets.filter(
          (t) => (a.customerId === undefined || t.customerId === a.customerId) && (a.status === undefined || t.status === a.status) && (a.priority === undefined || t.priority === a.priority),
        )
        const p = page(rows, a.cursor)
        if (!p) return fail('Invalid cursor.')
        return ok({
          tickets: p.rows.map(({ id, customerId, subject, priority, status, createdAt }) => ({ id, customerId, subject, priority, status, createdAt })),
          nextCursor: p.nextCursor,
          total: p.total,
        })
      },
    },
    get_ticket: {
      def: {
        description: 'One support ticket by id, with what the customer wrote. Returns {id, customerId, subject, body, priority, status, createdAt}.',
        input_schema: { type: 'object', properties: { id: str('Ticket id, e.g. T-0042') }, required: ['id'], additionalProperties: false },
      },
      run: (a) => {
        const t = world.tickets.find((x) => x.id === a.id)
        if (!t) return fail(`No ticket ${String(a.id)}.`)
        const { category: _hidden, ...shown } = t
        return ok(shown)
      },
    },
  }
  const defs = Object.entries(impl).map(([name, t]) => ({ name, ...t.def }))
  const call = (name: string, args: Args): ToolResult => {
    const t = impl[name]
    if (!t) return fail(`No tool ${name}.`)
    const known = Object.keys(t.def.input_schema.properties)
    const extra = Object.keys(args).filter((k) => !known.includes(k))
    if (extra.length) return fail(`Unknown argument(s) for ${name}: ${extra.join(', ')}. Expected: ${known.join(', ')}.`)
    const missing = (t.def.input_schema.required ?? []).filter((k) => args[k] === undefined)
    if (missing.length) return fail(`Missing argument(s) for ${name}: ${missing.join(', ')}.`)
    return t.run(args)
  }
  const host = new Map<string, HostTool>(defs.map((d) => [d.name, { effect: 'read', call: async (args) => call(d.name, args) }]))
  return { defs, call, host }
}
