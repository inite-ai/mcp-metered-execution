"""A small billing server: two reads, a priced write, a destructive tool behind approval."""

from __future__ import annotations

import itertools
import json
from typing import Any

import anyio

from metered_execution import HostTool, MeteredExecutor, Settings

DIMENSIONS = {
    "wallTimeMs": {"max": 5000, "default": 2000},
    "toolCalls": {"max": 100, "default": 20},
    "outputBytes": {"max": 65536, "default": 16384},
    "memoryBytes": {"max": 32 << 20},
    "cost": {"max": "1.00", "currency": "USD"},
}
CUSTOMERS = [
    {"id": "c1", "name": "Acme", "email": "ap@acme.test"},
    {"id": "c2", "name": "Globex", "email": "ap@globex.test"},
    {"id": "c3", "name": "Initech", "email": "ap@initech.test"},
]


def settings() -> Settings:
    return Settings(dimensions=DIMENSIONS, effects=["read", "write", "destructive"], receipt_ttl_ms=60_000, max_program_bytes=65536)


def text(s: str) -> list[dict[str, str]]:
    return [{"type": "text", "text": s}]


def invoices_of(customer_id: Any) -> list[dict[str, Any]]:
    return [] if customer_id == "c2" else [{"id": f"inv-{customer_id}", "overdue": True}]


class Billing:
    def __init__(self) -> None:
        self.executor = MeteredExecutor(settings())
        self.sent: list[str] = []
        self.deleted: list[str] = []
        self.tools = {
            "list_customers": HostTool("read", self._customers),
            "list_invoices": HostTool("read", self._invoices),
            "send_reminder": HostTool("write", self._remind, price="0.004"),
            "delete_customer": HostTool("destructive", self._delete, requires_approval=True),
            "slow": HostTool("write", self._slow),
        }

    def run(self, params: dict[str, Any], caller: str = "alice"):
        return self.executor.run(params, caller, self.tools.get)

    async def _customers(self, args: dict[str, Any]) -> dict[str, Any]:
        return {"content": text(json.dumps(CUSTOMERS)), "structuredContent": {"customers": CUSTOMERS}}

    async def _invoices(self, args: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(args.get("customerId"), str):
            return {"isError": True, "content": text("Invalid arguments for list_invoices: customerId must be a string")}
        invoices = invoices_of(args["customerId"])
        return {"content": text(json.dumps(invoices)), "structuredContent": {"invoices": invoices}}

    async def _remind(self, args: dict[str, Any]) -> dict[str, Any]:
        self.sent.append(args["invoiceId"])
        return {"content": text("sent"), "structuredContent": {"sent": args["invoiceId"]}}

    async def _delete(self, args: dict[str, Any]) -> dict[str, Any]:
        self.deleted.append(args["id"])
        return {"content": text("deleted")}

    async def _slow(self, args: dict[str, Any]) -> dict[str, Any]:
        await anyio.sleep(args["ms"] / 1000)
        return {"content": text("done")}


_n = itertools.count(1)


def params(program: str, **over: Any) -> dict[str, Any]:
    return {
        "executionId": f"exec-{next(_n)}",
        "runtime": "javascript",
        "program": program,
        "grant": {"effects": ["read"], "tools": {"list_customers": {}, "list_invoices": {}}},
        **over,
    }
