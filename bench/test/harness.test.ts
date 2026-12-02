import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TODAY, buildWorld } from '../src/data.ts'
import { executorFor } from '../src/executor.ts'
import { SOLUTIONS } from '../src/solutions.ts'
import { TASKS, extractAnswer, wrongFields } from '../src/tasks.ts'

const world = buildWorld()
const INPUTS: Record<string, (p: string) => unknown> = {
  t01_plan_and_mrr: (p) => ({ customerId: /C-\d{4}/.exec(p)![0] }),
  t02_invoice_due: (p) => ({ invoiceId: /INV-\d{5}/.exec(p)![0] }),
  t03_open_tickets: (p) => ({ customerId: /C-\d{4}/.exec(p)![0] }),
  t08_most_line_items: (p) => ({ customerId: /C-\d{4}/.exec(p)![0] }),
  t12_billing_complaint: (p) => ({ customerId: /C-\d{4}/.exec(p)![0] }),
}

test('the world is the same every time', () => {
  assert.deepEqual(buildWorld(), world)
  assert.equal(world.customers.length, 120)
})

test('nothing in the world contradicts the date the model is told', () => {
  for (const i of world.invoices) {
    if (i.paidDate) assert.ok(i.paidDate <= TODAY, `${i.id} paid ${i.paidDate}`)
    if (i.status === 'overdue') assert.ok(i.dueDate < TODAY, `${i.id} overdue but due ${i.dueDate}`)
    assert.equal(i.paidDate !== null, i.status === 'paid', i.id)
  }
  for (const t of world.tickets) assert.ok(t.createdAt <= TODAY, t.id)
  for (const c of world.customers) assert.ok(c.signupDate < TODAY, c.id)
})

test('no gold answer is empty or trivial', () => {
  for (const t of TASKS) {
    const gold = t.gold(world)
    for (const key of Object.keys(t.fields)) {
      const v = gold[key]
      assert.ok(v !== undefined && v !== null, `${t.id}.${key} is missing`)
      if (Array.isArray(v)) assert.ok(v.length >= 2, `${t.id}.${key} has ${v.length} item(s)`)
      if (typeof v === 'number') assert.ok(Number.isFinite(v), `${t.id}.${key}`)
    }
    assert.deepEqual(Object.keys(gold).sort(), Object.keys(t.fields).sort(), `${t.id}: gold keys and checked fields differ`)
  }
})

test('known-good: every reference program, run through the executor, earns a pass', async () => {
  const x = executorFor(world)
  for (const t of TASKS) {
    const r = await x.run(SOLUTIONS[t.id]!, INPUTS[t.id]?.(t.prompt(world)))
    assert.equal(r.status, 'completed', `${t.id}: ${JSON.stringify(r.error)}`)
    assert.deepEqual(wrongFields(t, r.output, t.gold(world)), [], `${t.id}: ${JSON.stringify(r.output)} vs ${JSON.stringify(t.gold(world))}`)
    if (t.kind === 'reading') assert.ok(r.receipt.usage.toolCalls <= t.calls(world), `${t.id}: stated call count`)
    else assert.equal(r.receipt.usage.toolCalls, t.calls(world), `${t.id}: stated call count`)
  }
})

test('known-bad: empty, off-by-one and reordered answers fail', () => {
  for (const t of TASKS) {
    const gold = t.gold(world)
    assert.notDeepEqual(wrongFields(t, {}, gold), [], `${t.id}: empty passed`)
    assert.notDeepEqual(wrongFields(t, undefined, gold), [], `${t.id}: nothing passed`)
    const [key, field] = Object.entries(t.fields)[0]!
    const v = gold[key]
    const bad = typeof v === 'number' ? v + 1 : Array.isArray(v) ? (field === 'ordered' ? [...v].reverse() : v.slice(1)) : String(v) + 'x'
    assert.ok(wrongFields(t, { ...gold, [key]: bad }, gold).includes(key), `${t.id}: a wrong ${key} passed`)
  }
})

test('the grader accepts the forms a correct answer takes', () => {
  const t = TASKS.find((x) => x.id === 't01_plan_and_mrr')!
  const gold = t.gold(world) as { plan: string; mrr: number }
  assert.deepEqual(wrongFields(t, { plan: gold.plan.toUpperCase(), mrr: String(gold.mrr), note: 'extra' }, gold), [])
  assert.deepEqual(extractAnswer('Here it is:\n```json\n{"a": 1}\n```\nDone.'), { a: 1 })
  assert.deepEqual(extractAnswer('first {"a": 0} then the answer {"a": {"b": 2}}'), { a: { b: 2 } })
  assert.equal(extractAnswer('no answer here'), undefined)
})

test('fan-out tasks really fan out, lookups do not', () => {
  for (const t of TASKS) {
    const n = t.calls(world)
    if (t.kind === 'lookup') assert.ok(n <= 2, `${t.id}: ${n}`)
    if (t.kind === 'fanout') assert.ok(n >= 5, `${t.id}: ${n}`)
  }
  console.log(Object.fromEntries(TASKS.map((t) => [t.id, t.calls(world)])))
})
