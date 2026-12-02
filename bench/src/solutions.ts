/**
 * One reference program per task. They prove every question can be answered through the tools
 * alone, and running them through the executor is the harness's known-good case.
 * The model never sees them.
 */
const PRELUDE = `
const sc = async (tools, name, args) => (await tools.call(name, args)).structuredContent
const all = async (tools, name, args, key) => {
  const out = []
  let cursor
  do { const p = await sc(tools, name, cursor ? { ...args, cursor } : args); out.push(...p[key]); cursor = p.nextCursor } while (cursor)
  return out
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
`

export const SOLUTIONS: Record<string, string> = {
  t01_plan_and_mrr: `export default async ({ tools, input }) => { const c = await sc(tools, 'get_customer', { id: input.customerId }); return { plan: c.plan, mrr: c.mrr } }`,
  t02_invoice_due: `export default async ({ tools, input }) => { const i = await sc(tools, 'get_invoice', { id: input.invoiceId }); return { dueDate: i.dueDate, status: i.status } }`,
  t03_open_tickets: `export default async ({ tools, input }) => ({ count: (await all(tools, 'list_tickets', { customerId: input.customerId, status: 'open' }, 'tickets')).length })`,
  t04_overdue_de: `export default async ({ tools }) => {
    const amounts = []
    for (const c of await all(tools, 'list_customers', { country: 'DE' }, 'customers'))
      amounts.push(...(await sc(tools, 'list_invoices', { customerId: c.id, status: 'overdue' })).invoices.map((i) => i.amount))
    return { total: sum(amounts), invoices: amounts.length }
  }`,
  t05_top5_smb_overdue: `export default async ({ tools }) => {
    const rows = []
    for (const c of await all(tools, 'list_customers', { segment: 'smb' }, 'customers'))
      rows.push({ id: c.id, total: sum((await sc(tools, 'list_invoices', { customerId: c.id, status: 'overdue' })).invoices.map((i) => i.amount)) })
    rows.sort((a, b) => b.total - a.total || (a.id < b.id ? -1 : 1))
    return { customers: rows.slice(0, 5).map((r) => r.id) }
  }`,
  t06_customers_per_country: `export default async ({ tools }) => {
    const out = {}
    for (const c of await all(tools, 'list_customers', {}, 'customers')) out[c.country] = (out[c.country] || 0) + 1
    return out
  }`,
  t07_urgent_open_scale: `export default async ({ tools }) => {
    const plan = {}
    const tickets = []
    for (const t of await all(tools, 'list_tickets', { status: 'open', priority: 'urgent' }, 'tickets')) {
      if (!(t.customerId in plan)) plan[t.customerId] = (await sc(tools, 'get_customer', { id: t.customerId })).plan
      if (plan[t.customerId] === 'scale') tickets.push(t.id)
    }
    return { tickets }
  }`,
  t08_most_line_items: `export default async ({ tools, input }) => {
    let best
    for (const i of (await sc(tools, 'list_invoices', { customerId: input.customerId })).invoices) {
      const full = await sc(tools, 'get_invoice', { id: i.id })
      if (!best || full.lineItems.length > best.lineItems.length) best = full
    }
    return { invoiceId: best.id, amount: best.amount }
  }`,
  t09_days_to_pay_fr: `export default async ({ tools }) => {
    const d = []
    for (const c of await all(tools, 'list_customers', { segment: 'mid', country: 'FR' }, 'customers'))
      for (const i of (await sc(tools, 'list_invoices', { customerId: c.id, status: 'paid' })).invoices)
        d.push(Math.round((Date.parse(i.paidDate) - Date.parse(i.dueDate)) / 86400000))
    return { invoices: d.length, avgDays: Math.round((sum(d) / d.length) * 10) / 10 }
  }`,
  t10_jp_two_overdue: `export default async ({ tools }) => {
    const customers = []
    for (const c of await all(tools, 'list_customers', { country: 'JP' }, 'customers'))
      if ((await sc(tools, 'list_invoices', { customerId: c.id, status: 'overdue' })).invoices.length >= 2) customers.push(c.id)
    return { customers }
  }`,
  t11_mrr_by_segment: `export default async ({ tools }) => {
    const out = { smb: 0, mid: 0, enterprise: 0 }
    for (const c of await all(tools, 'list_customers', {}, 'customers')) { const full = await sc(tools, 'get_customer', { id: c.id }); out[full.segment] += full.mrr }
    return out
  }`,
  t12_billing_complaint: `export default async ({ tools, input }) => {
    for (const t of await all(tools, 'list_tickets', { customerId: input.customerId }, 'tickets'))
      if (/charged|amount taken/.test((await sc(tools, 'get_ticket', { id: t.id })).body)) return { ticketId: t.id }
  }`,
}
for (const k of Object.keys(SOLUTIONS)) SOLUTIONS[k] = SOLUTIONS[k] + '\n' + PRELUDE
