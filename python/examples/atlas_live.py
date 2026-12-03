"""The Python client against a server that is not this implementation: the INITE
Atlas runs the TypeScript executor behind a hand-written JSON-RPC door.

One task two ways, with no model in the loop:
  direct:  one tools/call per read; every result would enter a model's context.
  program: one execution/run; the server makes the reads and only the output comes back.

    python examples/atlas_live.py
"""

import json
import time
import uuid

import anyio
from mcp.client import Client

from metered_execution import EXTENSION_ID
from metered_execution.client import get_execution, metered_execution, run_program

ATLAS = "https://inite.ai/api/mcp/atlas"
N = 12
SEARCH = {"category": "coding", "slices": ["free-plan"], "limit": N}

PROGRAM = """export default async ({ tools, input }) => {
  const found = (await tools.call('atlas_search', input.search)).structuredContent
  const rows = []
  for (const t of found.tools) {
    const card = (await tools.call('atlas_lookup', { tool: t.domain })).structuredContent
    const p = card.pricing && card.pricing.startsAt
    rows.push({ name: card.name, domain: card.domain, paidFrom: p ? p.amount + ' ' + p.currency + '/' + p.per : null })
  }
  return { shelf: 'coding, free plan', of: found.total, rows }
}"""


def text_of(result) -> str:
    return "\n".join(getattr(c, "text", "") for c in result.content)


async def main() -> None:
    async with Client(ATLAS, extensions=[metered_execution()]) as client:
        advertised = (client.server_capabilities.extensions or {}).get(EXTENSION_ID)
        if not advertised:
            raise SystemExit(f"{ATLAS} does not advertise {EXTENSION_ID}.")
        print("protocol", client.protocol_version, "advertised:", json.dumps(advertised))

        t0 = time.monotonic()
        found = await client.call_tool("atlas_search", SEARCH)
        chars, calls = len(json.dumps(SEARCH)) + len(text_of(found)), 1
        for tool in found.structured_content["tools"]:
            args = {"tool": tool["domain"]}
            chars += len(json.dumps(args)) + len(text_of(await client.call_tool("atlas_lookup", args)))
            calls += 1
        direct_ms = round((time.monotonic() - t0) * 1000)

        t0 = time.monotonic()
        result = await run_program(
            client,
            {
                "executionId": str(uuid.uuid4()),
                "runtime": "javascript",
                "program": PROGRAM,
                "input": {"search": SEARCH},
                "grant": {"effects": ["read"], "tools": {"atlas_search": {"maxCalls": 1}, "atlas_lookup": {"maxCalls": N}}},
                "budget": {"toolCalls": N + 1, "wallTimeMs": 10_000, "outputBytes": 8192},
            },
        )
        program_ms = round((time.monotonic() - t0) * 1000)
        if result["status"] != "completed":
            raise SystemExit(json.dumps(result, indent=2))
        again = await get_execution(client, result["executionId"])

    receipt = result["receipt"]
    program_chars = len(PROGRAM) + len(json.dumps({"search": SEARCH})) + len(json.dumps(result["output"]))
    print(f"direct:  {calls} round trips, {chars} chars into context, {direct_ms} ms")
    print(f"program: 1 round trip, {program_chars} chars into context, {program_ms} ms")
    print(
        f"receipt: {receipt['disposition']}; {receipt['usage']['toolCalls']} calls of {receipt['limits']['toolCalls']} allowed; "
        f"{sum(c.get('resultBytes', 0) for c in receipt['calls'])} bytes of tool results stayed on the server; "
        f"execution/get returned the same receipt: {again['receipt'] == receipt}"
    )


anyio.run(main)
