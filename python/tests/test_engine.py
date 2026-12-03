"""The rules of the draft, on the executor without the protocol. The same cases as reference/test/engine.test.ts."""

from __future__ import annotations

import json
import re

import anyio
import pytest
from fixture import Billing, params

from metered_execution import ExecutionRejected, canonical_json, sha256

pytestmark = pytest.mark.anyio

OVERDUE = """export default async ({ tools }) => {
  const { customers } = (await tools.call('list_customers')).structuredContent
  const out = []
  for (const c of customers) {
    const { invoices } = (await tools.call('list_invoices', { customerId: c.id })).structuredContent
    if (invoices.length) out.push({ customer: c.name, overdue: invoices.length })
  }
  return out
}"""


def grant_write() -> dict:
    return {"effects": ["read", "write"], "tools": {"list_customers": {}, "list_invoices": {}, "send_reminder": {}}}


async def rejected(awaitable) -> ExecutionRejected:
    with pytest.raises(ExecutionRejected) as caught:
        await awaitable
    return caught.value


async def test_a_read_only_program_completes_and_the_receipt_accounts_for_every_call():
    r = await Billing().run(params(OVERDUE))
    assert r["status"] == "completed"
    assert r["output"] == [{"customer": "Acme", "overdue": 1}, {"customer": "Initech", "overdue": 1}]
    receipt = r["receipt"]
    assert receipt["disposition"] == "completed"
    assert receipt["usage"]["toolCalls"] == 4
    assert receipt["effects"] == {"applied": 0, "unknown": 0, "notApplied": 0}
    assert [[c["seq"], c["tool"], c["effect"], c["outcome"]] for c in receipt["calls"]] == [
        [1, "list_customers", "read", "ok"],
        [2, "list_invoices", "read", "ok"],
        [3, "list_invoices", "read", "ok"],
        [4, "list_invoices", "read", "ok"],
    ]
    assert re.fullmatch(r"sha256:[0-9a-f]{64}", receipt["calls"][1]["argumentsDigest"])
    assert "arguments" not in receipt["calls"][1], "digest level carries no arguments"
    assert receipt["usage"]["outputBytes"] == len(json.dumps(r["output"], separators=(",", ":")))
    assert receipt["usage"]["memoryBytes"] > 0
    assert receipt["programDigest"] == sha256(OVERDUE)


async def test_the_grant_is_checked_before_anything_runs():
    b = Billing()
    program = "export default async ({ tools }) => tools.call('send_reminder', { invoiceId: 'x' })"
    e = await rejected(b.run(params(program, grant={"effects": ["read"], "tools": {"send_reminder": {}}})))
    assert e.reason == "effect_not_granted"
    assert e.data["tools"] == [{"name": "send_reminder", "effect": "write"}]
    assert b.sent == []
    assert (await rejected(b.run(params(program, grant={"tools": {"nope": {}}})))).reason == "unknown_tool"
    assert (await rejected(b.run(params(program, runtime="python")))).reason == "unknown_runtime"
    assert (await rejected(b.run(params("x" * 70_000)))).reason == "program_too_large"


async def test_a_budget_the_server_cannot_enforce_is_refused():
    b = Billing()
    assert (await rejected(b.run(params(OVERDUE, budget={"computeUnits": 1000})))).reason == "unsupported_dimension"
    assert (await rejected(b.run(params(OVERDUE, budget={"cost": {"amount": "1", "currency": "EUR"}})))).reason == "unsupported_dimension"
    assert (await rejected(b.run(params(OVERDUE, budget={"toolCalls": -1})))).reason == "unsupported_dimension"


async def test_a_request_above_the_ceiling_is_lowered_and_the_receipt_says_to_what():
    r = await Billing().run(params(OVERDUE, budget={"toolCalls": 10_000, "cost": {"amount": "50", "currency": "USD"}}))
    assert r["receipt"]["limits"]["toolCalls"] == 100
    assert r["receipt"]["limits"]["cost"] == {"amount": "1", "currency": "USD"}


async def test_running_out_of_tool_calls_ends_the_program_and_it_cannot_catch_it():
    b = Billing()
    program = """export default async ({ tools }) => {
      try { for (let i = 0; i < 10; i++) await tools.call('send_reminder', { invoiceId: 'inv-' + i }) }
      catch (e) { return 'caught' }
      return 'finished'
    }"""
    r = await b.run(params(program, grant=grant_write(), budget={"toolCalls": 3}))
    assert r["status"] == "budget_exhausted"
    assert r["error"] == {"reason": "budget_exhausted", "message": "The toolCalls budget ran out.", "dimension": "toolCalls", "seq": 3}
    assert "output" not in r
    assert r["receipt"]["usage"]["toolCalls"] == 3
    assert r["receipt"]["disposition"] == "failed_after_effects"
    assert r["receipt"]["effects"] == {"applied": 3, "unknown": 0, "notApplied": 0}
    assert len(b.sent) == 3


async def test_the_cost_budget_is_never_overshot():
    b = Billing()
    program = "export default async ({ tools }) => { for (let i = 0; i < 10; i++) await tools.call('send_reminder', { invoiceId: 'inv-' + i }) }"
    r = await b.run(params(program, grant=grant_write(), budget={"cost": {"amount": "0.01", "currency": "USD"}}))
    assert r["status"] == "budget_exhausted"
    assert r["error"]["dimension"] == "cost"
    assert r["receipt"]["usage"]["cost"] == {"amount": "0.008", "currency": "USD"}
    assert r["receipt"]["calls"][0]["cost"] == {"amount": "0.004", "currency": "USD"}
    assert len(b.sent) == 2


async def test_a_program_can_read_what_is_left_and_stop_on_its_own():
    program = """export default async ({ tools, budget }) => {
      let n = 0
      while (budget.remaining().toolCalls > 0) { await tools.call('list_customers'); n++ }
      return { n, cost: budget.remaining().cost }
    }"""
    r = await Billing().run(params(program, budget={"toolCalls": 5}))
    assert r["status"] == "completed"
    assert r["output"] == {"n": 5, "cost": {"amount": "1", "currency": "USD"}}


async def test_a_busy_loop_is_stopped_at_the_wall_time_limit():
    r = await Billing().run(params("export default async () => { try { for (;;) {} } catch (e) { return 'caught' } }", budget={"wallTimeMs": 150}))
    assert r["status"] == "budget_exhausted"
    assert r["error"]["dimension"] == "wallTimeMs"
    assert r["receipt"]["disposition"] == "not_executed"
    assert 150 <= r["receipt"]["usage"]["wallTimeMs"] < 600


async def test_a_loop_of_slow_native_calls_is_stopped_on_time_too():
    # In an interpreter that is only asked to stop, this runs for seconds past its limit. Here its process is ended.
    late = "export default async () => { const s = 'a'.repeat(1.5e7); let n = 0; for (let i = 0; i < 4000; i++) n += s.lastIndexOf('b'); return n }"
    r = await Billing().run(params(late, grant={"tools": {}}, budget={"wallTimeMs": 100}))
    assert r["status"] == "budget_exhausted"
    assert r["error"]["dimension"] == "wallTimeMs"
    assert "output" not in r
    assert r["receipt"]["usage"]["wallTimeMs"] < 600


async def test_a_call_still_in_flight_at_the_limit_is_reported_as_unknown():
    r = await Billing().run(
        params("export default async ({ tools }) => tools.call('slow', { ms: 2000 })", grant={"effects": ["write"], "tools": {"slow": {}}}, budget={"wallTimeMs": 200})
    )
    assert r["status"] == "budget_exhausted"
    assert r["receipt"]["calls"][0]["outcome"] == "unknown"
    assert r["receipt"]["calls"][0]["applied"] == "unknown"
    assert r["receipt"]["effects"] == {"applied": 0, "unknown": 1, "notApplied": 0}
    assert r["receipt"]["disposition"] == "failed_after_effects"


async def test_a_program_that_throws_after_writing_says_what_was_applied():
    program = """export default async ({ tools }) => {
      await tools.call('send_reminder', { invoiceId: 'a' })
      await tools.call('send_reminder', { invoiceId: 'b' })
      return undefined.email
    }"""
    r = await Billing().run(params(program, grant=grant_write()))
    assert r["status"] == "failed"
    assert r["error"]["reason"] == "program_error"
    assert "TypeError" in r["error"]["message"]
    assert r["error"]["seq"] == 2
    assert r["receipt"]["disposition"] == "failed_after_effects"
    assert r["receipt"]["effects"]["applied"] == 2


async def test_failed_no_effects_after_reads_and_not_executed_for_a_syntax_error():
    b = Billing()
    a = await b.run(params("export default async ({ tools }) => { await tools.call('list_customers'); throw new Error('no') }"))
    assert a["receipt"]["disposition"] == "failed_no_effects"
    assert a["error"]["message"] == "Error: no"
    s = await b.run(params("export default async ( => {"))
    assert s["status"] == "failed"
    assert s["error"]["reason"] == "compile_error"
    assert s["receipt"]["disposition"] == "not_executed"
    assert (await b.run(params("export const x = 1")))["error"]["reason"] == "compile_error"
    assert (await b.run(params("export default 42")))["error"]["reason"] == "compile_error"


async def test_calls_outside_the_grant_are_refused_recorded_and_catchable():
    b = Billing()
    program = """export default async ({ tools }) => {
      const codes = []
      for (const [name, args] of [['send_reminder', { invoiceId: 'x' }], ['list_invoices', { customerId: 'c1' }], ['list_invoices', { customerId: 'c1' }], ['delete_customer', { id: 'c1' }]]) {
        try { await tools.call(name, args); codes.push('ok') } catch (e) { codes.push(e.code) }
      }
      return codes
    }"""
    r = await b.run(params(program, grant={"effects": ["read", "destructive"], "tools": {"list_invoices": {"maxCalls": 1}, "delete_customer": {}}}, trace="full"))
    assert r["output"] == ["permission_denied", "ok", "permission_denied", "approval_required"]
    calls = r["receipt"]["calls"]
    assert [c["outcome"] for c in calls] == ["denied", "ok", "denied", "denied"]
    assert r["receipt"]["usage"]["toolCalls"] == 1, "denied calls are not dispatched and not counted"
    assert calls[3]["arguments"] == {"id": "c1"}
    assert "effect" not in calls[0] and calls[3]["applied"] == "no"
    assert (b.sent, b.deleted) == ([], [])


async def test_an_uncaught_refusal_is_the_reason_the_execution_failed():
    r = await Billing().run(params("export default async ({ tools }) => tools.call('send_reminder', { invoiceId: 'x' })"))
    assert (r["status"], r["error"]["reason"], r["receipt"]["disposition"]) == ("failed", "permission_denied", "not_executed")


async def test_approval_travels_in_the_grant():
    b = Billing()
    program = "export default async ({ tools }) => (await tools.call('delete_customer', { id: 'c3' })).isError"
    r = await b.run(params(program, grant={"effects": ["destructive"], "tools": {"delete_customer": {"approved": True, "maxCalls": 1}}}))
    assert r["output"] is False
    assert b.deleted == ["c3"]
    assert r["receipt"]["calls"][0]["applied"] == "yes"


async def test_bad_arguments_come_back_as_a_tool_error_the_program_can_read():
    r = await Billing().run(params("export default async ({ tools }) => (await tools.call('list_invoices', { customerId: 7 })).isError"))
    assert r["output"] is True
    assert r["receipt"]["calls"][0]["outcome"] == "tool_error"


async def test_output_over_the_limit_is_refused_whole_not_cut():
    r = await Billing().run(params("export default async () => 'x'.repeat(5000)", budget={"outputBytes": 1000}))
    assert r["status"] == "budget_exhausted"
    assert r["error"]["dimension"] == "outputBytes"
    assert "output" not in r


async def test_memory_is_bounded():
    program = "export default async () => { const a = []; for (;;) { try { a.push(new Array(10000).fill(a.length)) } catch (e) {} } }"
    r = await Billing().run(params(program, budget={"memoryBytes": 4 << 20, "wallTimeMs": 1500}))
    assert r["status"] == "budget_exhausted"


async def test_memory_over_the_budget_is_seen_at_the_next_call():
    program = "export default async ({ tools }) => { const a = new Array(700000).fill(1.5); await tools.call('list_customers'); return a.length }"
    r = await Billing().run(params(program, budget={"memoryBytes": 4 << 20}))
    assert r["status"] == "budget_exhausted"
    assert r["error"]["dimension"] == "memoryBytes"
    assert r["receipt"]["usage"]["toolCalls"] == 0


async def test_the_sandbox_has_no_way_out_but_tools_call():
    program = """export default async () => {
      let imported; try { await import('node:fs'); imported = true } catch { imported = false }
      return [typeof fetch, typeof process, typeof require, typeof XMLHttpRequest, typeof WebSocket, typeof Deno, typeof os, typeof std, typeof __host, typeof __boot, imported]
    }"""
    r = await Billing().run(params(program))
    assert r["output"] == ["undefined"] * 10 + [False]


async def test_the_library_of_es2023_is_there():
    program = """export default async () => [[1, 2, 3].at(-1), 'ab'.at(-1), Object.hasOwn({ a: 1 }, 'a'), [1, 2, 3].findLast((x) => x < 3),
      [3, 1, 2].toSorted(), [1, 2].toReversed(), [1, 2, 3].with(1, 9), [1, 2, 3].toSpliced(0, 1), { a: null }?.a ?? 'd']"""
    r = await Billing().run(params(program))
    assert r["output"] == [3, "b", True, 2, [1, 2, 3], [2, 1], [1, 9, 3], [2, 3], "d"]


async def test_an_execution_is_stored_under_its_id_for_its_caller_only_and_never_runs_twice():
    b = Billing()
    p = params("export default async ({ tools }) => (await tools.call('send_reminder', { invoiceId: 'once' })).structuredContent", grant=grant_write())
    first = await b.run(p)
    assert b.executor.get(p["executionId"], "alice") == first
    assert (await rejected(b.run(p))).reason == "duplicate_execution"
    assert b.sent == ["once"]
    with pytest.raises(ExecutionRejected) as caught:
        b.executor.get(p["executionId"], "mallory")
    assert caught.value.reason == "unknown_execution"


async def test_a_cancelled_execution_keeps_its_receipt():
    b = Billing()
    p = params(
        "export default async ({ tools }) => { await tools.call('send_reminder', { invoiceId: 'a' }); await tools.call('slow', { ms: 3000 }) }",
        grant={"effects": ["write"], "tools": {"send_reminder": {}, "slow": {}}},
    )
    async with anyio.create_task_group() as tg:
        tg.start_soon(b.run, p)
        await anyio.sleep(0.3)
        assert b.executor.get(p["executionId"], "alice")["status"] == "running"
        tg.cancel_scope.cancel()
    r = b.executor.get(p["executionId"], "alice")
    assert r["status"] == "cancelled"
    assert r["receipt"]["effects"] == {"applied": 1, "unknown": 1, "notApplied": 0}
    assert r["receipt"]["disposition"] == "failed_after_effects"


async def test_calls_may_run_concurrently_and_unawaited_calls_are_still_accounted_for():
    program = """export default async ({ tools }) => {
      tools.call('list_customers')
      const all = await Promise.all(['c1', 'c2', 'c3'].map((id) => tools.call('list_invoices', { customerId: id })))
      return all.map((r) => r.structuredContent.invoices.length)
    }"""
    r = await Billing().run(params(program))
    assert r["output"] == [1, 0, 1]
    assert len(r["receipt"]["calls"]) == 4 and all(c["outcome"] == "ok" for c in r["receipt"]["calls"])


async def test_many_executions_in_a_row_including_ones_cut_short_leave_the_engine_working():
    b = Billing()
    for _ in range(25):
        cut = await b.run(params("export default async ({ tools }) => { for (;;) await tools.call('list_customers') }", budget={"toolCalls": 2}))
        assert cut["status"] == "budget_exhausted"
    assert (await b.run(params(OVERDUE)))["status"] == "completed"


async def test_input_reaches_the_program_as_it_was_sent():
    program = "export default async ({ input }) => [input === undefined, input]"
    b = Billing()
    assert (await b.run(params(program)))["output"] == [True, None]
    assert (await b.run(params(program, input=None)))["output"] == [False, None]
    assert (await b.run(params(program, input={"a": [1, 2.5, "é"]})))["output"] == [False, {"a": [1, 2.5, "é"]}]


def test_canonical_json_is_the_one_the_typescript_reference_writes():
    v = json.loads(r'{"b":[1,2.5,1e21,1e-7,0.000001,123456789012345680000,-0,true,null],"a":"é€😀\ud800","é":1,"z":{"y":1.0,"x":"\n\"\u007f"},"😀":2,"￿":3}')
    # The digest reference/src/model.ts gives for the same value.
    assert sha256(canonical_json(v)) == "sha256:3809cadb98b7e06e81bde9e4f882e8fb349dd609a80bd4dfa78ebe9247131a11"
    assert canonical_json({"b": {"d": 1, "c": 2}, "a": [{"z": 1, "y": 2}]}) == '{"a":[{"y":2,"z":1}],"b":{"c":2,"d":1}}'
