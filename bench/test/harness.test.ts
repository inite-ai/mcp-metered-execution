import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TODAY, buildWorld } from '../src/data.ts'
import { executorFor } from '../src/executor.ts'
import { toolsFor } from '../src/arms.ts'
import { SOLUTIONS } from '../src/solutions.ts'
import { TASKS, extractAnswer, wrongFields } from '../src/tasks.ts'
import { WRITE_SOLUTIONS, WRITE_TASKS, wrongSends } from '../src/writes.ts'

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

test('the other wordings of a question name the same subject and ask for the same keys', async () => {
  const { promptOf } = await import('../src/tasks.ts')
  for (const t of TASKS) {
    const ids = (p: string) => [...p.matchAll(/(?:C-\d{4}|INV-\d{5})/g)].map((m) => m[0]).sort()
    const asked = (p: string) => p.slice(p.lastIndexOf('Answer with'))
    const first = promptOf(t, 0, world)
    for (const v of [1, 2]) {
      const other = promptOf(t, v, world)
      assert.notEqual(other, first, `${t.id} v${v}`)
      assert.deepEqual(ids(other), ids(first), `${t.id} v${v} names another subject`)
      assert.equal(asked(other), asked(first), `${t.id} v${v} asks for other keys`)
    }
  }
})

test('unrelated tools: the first forty are those of the published run, and none shadows a real tool', async () => {
  const { ALL_DISTRACTORS, DISTRACTORS, distractors } = await import('../src/catalog.ts')
  assert.equal(DISTRACTORS.length, 40)
  assert.deepEqual(distractors(40), DISTRACTORS)
  assert.equal(ALL_DISTRACTORS.length, 200)
  const names = [...ALL_DISTRACTORS.map((d) => d.name), ...executorFor(world).defs.map((d) => d.name)]
  assert.equal(new Set(names).size, names.length)
})

test('a tool call takes the latency asked for, directly and inside a program', async () => {
  const x = executorFor(world, [], 40)
  const t0 = Date.now()
  await x.host.get('get_customer')!.call({ id: world.customers[0]!.id }, new AbortController().signal)
  assert.ok(Date.now() - t0 >= 38, 'direct')
  const t1 = Date.now()
  const r = await x.run(`export default async ({ tools }) => { await tools.call('get_customer', { id: '${world.customers[0]!.id}' }); await tools.call('get_customer', { id: '${world.customers[1]!.id}' }); return 1 }`)
  assert.equal(r.status, 'completed')
  assert.ok(Date.now() - t1 >= 76, 'nested')
})

test('write tasks: the reference programs prepare exactly the expected reminders, and nothing goes out before the commit', async () => {
  for (const t of WRITE_TASKS) {
    const x = executorFor(world, [], 0, true)
    const targets = t.targets(world)
    assert.ok(targets.length >= 5, `${t.id}: ${targets.length} targets`)
    const r = await x.run(WRITE_SOLUTIONS[t.id]!(world))
    assert.equal(r.status, 'completed', `${t.id}: ${JSON.stringify(r.error)}`)
    assert.deepEqual(x.sent, [], `${t.id}: sent before the commit`)
    assert.equal(r.receipt.usage.toolCalls + r.receipt.prepared!.length, t.calls(world), `${t.id}: stated call count`)
    const committed = await x.commit(r)
    assert.ok(committed.every((c) => c.outcome === 'ok' && !c.replayed))
    assert.deepEqual(wrongSends(x.sent, targets), [], t.id)
    await x.commit(r)
    assert.deepEqual(wrongSends(x.sent, targets), [], `${t.id}: a second commit sent nothing more`)
  }
  // The third task leaves some overdue enterprise invoices alone: reminding about all of them is wrong.
  assert.ok(WRITE_TASKS[2]!.targets(world).length < world.invoices.filter((i) => i.status === 'overdue' && world.customers.find((c) => c.id === i.customerId)!.segment === 'enterprise').length)
})

test('write tasks: a program cannot send, a direct call can, and the grader sees missing, extra and repeated reminders', async () => {
  const x = executorFor(world, [], 0, true)
  const id = WRITE_TASKS[0]!.targets(world)[0]!
  const r = await x.run(`export default async ({ tools }) => { try { await tools.call('send_reminder', { invoiceId: '${id}' }) } catch (e) { return e.code } }`)
  assert.equal(r.output, 'prepare_only')
  assert.deepEqual(x.sent, [])
  assert.equal((await x.host.get('send_reminder')!.call({ invoiceId: id }, new AbortController().signal)).isError, undefined)
  const paid = world.invoices.find((i) => i.status === 'paid')!.id
  assert.equal((await x.host.get('send_reminder')!.call({ invoiceId: paid }, new AbortController().signal)).isError, true)
  assert.deepEqual(x.sent, [id])
  const soft = await x.run(`export default async ({ tools }) => { try { await tools.prepare('send_reminder', { invoiceId: '${paid}' }) } catch (e) { return e.code } }`)
  assert.equal(soft.output, 'would_fail', 'a reminder for a paid invoice is refused when it is prepared')
  assert.equal(soft.receipt.prepared, undefined)
  assert.deepEqual(wrongSends(['a', 'a', 'c'], ['a', 'b']), ['missing 1', 'extra 1', 'sent twice 1'])
  assert.deepEqual(wrongSends([], ['a']), ['missing 1'])
  assert.equal(toolsFor('direct', x.defs, [], true).length, 7)
  assert.equal(toolsFor('direct', executorFor(world).defs, []).length, 6, 'the question suite has no write tool')
})
