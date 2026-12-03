"""The extension on the wire, through the official Python SDK's server and client."""

from __future__ import annotations

from typing import Any

import pytest
from fixture import CUSTOMERS, invoices_of, params, settings
from mcp.client import Client
from mcp.server.mcpserver import MCPServer
from mcp.shared.exceptions import MCPError
from mcp_types import ToolAnnotations

from metered_execution import EXTENSION_ID
from metered_execution.client import get_execution, metered_execution, run_program
from metered_execution.server import MeteredExecution, ToolPolicy

pytestmark = pytest.mark.anyio

READ = ToolAnnotations(read_only_hint=True)
ADDS = ToolAnnotations(read_only_hint=False, destructive_hint=False)


def billing() -> tuple[MCPServer, list[str]]:
    sent: list[str] = []
    metered = MeteredExecution(settings(), policy={"send_reminder": ToolPolicy(price="0.004"), "delete_customer": ToolPolicy(requires_approval=True)}, offered=lambda name, ctx: name != "hidden")
    server = metered.serve(MCPServer("billing", extensions=[metered]))

    @server.tool(annotations=READ)
    def list_customers() -> dict[str, Any]:
        """Every customer."""
        return {"customers": CUSTOMERS}

    @server.tool(annotations=READ)
    def list_invoices(customerId: str) -> dict[str, Any]:  # noqa: N803
        """A customer's overdue invoices."""
        return {"invoices": invoices_of(customerId)}

    @server.tool(annotations=ADDS)
    def send_reminder(invoiceId: str) -> dict[str, Any]:  # noqa: N803
        """Sends a reminder."""
        sent.append(invoiceId)
        return {"sent": invoiceId}

    @server.tool()
    def delete_customer(id: str) -> str:
        """Deletes a customer."""
        return "deleted"

    @server.tool(annotations=READ)
    def hidden() -> str:
        """Callable directly, never from a program."""
        return "secret"

    return server, sent


OVERDUE = """export default async ({ tools }) => {
  const { customers } = (await tools.call('list_customers')).structuredContent
  const out = []
  for (const c of customers) {
    const { invoices } = (await tools.call('list_invoices', { customerId: c.id })).structuredContent
    if (invoices.length) out.push({ customer: c.name, overdue: invoices.length })
  }
  return out
}"""


async def test_the_server_advertises_the_extension_with_its_limits():
    server, _ = billing()
    async with Client(server, extensions=[metered_execution()]) as client:
        advertised = client.server_capabilities.extensions[EXTENSION_ID]
    assert advertised["runtimes"] == ["javascript"]
    assert advertised["dimensions"]["toolCalls"] == {"max": 100, "default": 20}
    assert advertised["effects"] == ["read", "write", "destructive"]


async def test_execution_run_and_execution_get_over_the_wire():
    server, sent = billing()
    async with Client(server, extensions=[metered_execution()]) as client:
        r = await run_program(client, params(OVERDUE))
        assert r["status"] == "completed"
        assert r["output"] == [{"customer": "Acme", "overdue": 1}, {"customer": "Initech", "overdue": 1}]
        assert [c["outcome"] for c in r["receipt"]["calls"]] == ["ok"] * 4
        again = await get_execution(client, r["executionId"])
        assert again["receipt"] == r["receipt"]

        program = "export default async ({ tools }) => (await tools.call('send_reminder', { invoiceId: 'inv-c1' })).structuredContent"
        w = await run_program(client, params(program, grant={"effects": ["write"], "tools": {"send_reminder": {"maxCalls": 1}}}))
        assert w["output"] == {"sent": "inv-c1"}
        assert w["receipt"]["calls"][0]["applied"] == "yes"
        assert w["receipt"]["usage"]["cost"] == {"amount": "0.004", "currency": "USD"}
        assert sent == ["inv-c1"]


async def test_the_same_tools_stay_callable_with_tools_call():
    server, _ = billing()
    async with Client(server) as client:
        result = await client.call_tool("list_invoices", {"customerId": "c1"})
    assert result.structured_content == {"invoices": [{"id": "inv-c1", "overdue": True}]}


async def test_bad_arguments_are_a_tool_error_inside_a_program_as_they_are_for_tools_call():
    server, _ = billing()
    async with Client(server, extensions=[metered_execution()]) as client:
        r = await run_program(client, params("export default async ({ tools }) => (await tools.call('list_invoices', { customerId: 7 })).isError"))
    assert r["output"] is True
    assert r["receipt"]["calls"][0]["outcome"] == "tool_error"


async def test_a_refused_request_is_a_json_rpc_error_with_a_reason_and_nothing_ran():
    server, sent = billing()
    program = "export default async ({ tools }) => tools.call('send_reminder', { invoiceId: 'x' })"
    async with Client(server, extensions=[metered_execution()]) as client:
        with pytest.raises(MCPError) as caught:
            await run_program(client, params(program, grant={"effects": ["read"], "tools": {"send_reminder": {}}}))
        assert caught.value.code == -32602
        assert caught.value.data["reason"] == "effect_not_granted"
        assert caught.value.data["tools"] == [{"name": "send_reminder", "effect": "write"}]
        with pytest.raises(MCPError) as caught:
            await run_program(client, params(program, grant={"effects": ["read", "write"], "tools": {"delete_customer": {}}}))
        assert caught.value.data["tools"] == [{"name": "delete_customer", "effect": "destructive"}], "no annotations means destructive"
        with pytest.raises(MCPError) as caught:
            await run_program(client, params(program, grant={"tools": {"hidden": {}}}))
        assert caught.value.data["reason"] == "unknown_tool", "a tool the server does not hand to programs is unknown to the grant"
        with pytest.raises(MCPError) as caught:
            await get_execution(client, "never-ran")
        assert caught.value.data["reason"] == "unknown_execution"
        with pytest.raises(MCPError) as caught:
            await run_program(client, {"executionId": "", "runtime": "javascript", "program": "x", "grant": {"tools": {}}})
        assert caught.value.code == -32602
    assert sent == []


async def test_a_client_that_did_not_declare_the_extension_is_told_which_capability_is_missing():
    server, _ = billing()
    async with Client(server) as client:
        with pytest.raises(MCPError) as caught:
            await run_program(client, params(OVERDUE))
    assert caught.value.code == -32021
    assert caught.value.data["requiredCapabilities"]["extensions"] == {EXTENSION_ID: {}}
