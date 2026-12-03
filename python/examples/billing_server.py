"""A small server with the extension, over Streamable HTTP, for trying any client against it.

    python examples/billing_server.py [port]        # http://127.0.0.1:8765/mcp
"""

import sys
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp_types import ToolAnnotations

from metered_execution import Settings
from metered_execution.server import MeteredExecution, ToolPolicy

CUSTOMERS = [{"id": "c1", "name": "Acme"}, {"id": "c2", "name": "Globex"}, {"id": "c3", "name": "Initech"}]

metered = MeteredExecution(
    Settings(
        dimensions={
            "wallTimeMs": {"max": 5000, "default": 2000},
            "toolCalls": {"max": 100, "default": 20},
            "outputBytes": {"max": 65536, "default": 16384},
            "memoryBytes": {"max": 32 << 20},
            "cost": {"max": "1.00", "currency": "USD"},
        },
        effects=["read", "write"],
    ),
    policy={"send_reminder": ToolPolicy(price="0.004")},
)
server = metered.serve(MCPServer("billing", extensions=[metered]))


@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def list_customers() -> dict[str, Any]:
    """Every customer."""
    return {"customers": CUSTOMERS}


@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def list_invoices(customerId: str) -> dict[str, Any]:  # noqa: N803
    """A customer's overdue invoices."""
    return {"invoices": [] if customerId == "c2" else [{"id": f"inv-{customerId}", "overdue": True}]}


@server.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False))
def send_reminder(invoiceId: str) -> dict[str, Any]:  # noqa: N803
    """Sends a reminder for an invoice."""
    return {"sent": invoiceId}


if __name__ == "__main__":
    server.run("streamable-http", host="127.0.0.1", port=int(sys.argv[1]) if len(sys.argv) > 1 else 8765)
