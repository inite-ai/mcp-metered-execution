# Python implementation: `ai.inite/metered-execution`

Implements revision 0.1.0 of [`../seps/0000-metered-execution.md`](../seps/0000-metered-execution.md)
on the official MCP Python SDK (2.3.0). The second implementation of the draft,
written from its text and checked against the TypeScript one in [`../reference`](../reference).

Prepared with AI assistance. Experimental; not for production.

```sh
uv venv --python 3.13 && uv pip install -e ".[dev]"    # Python 3.10 to 3.13
.venv/bin/python -m pytest                             # 33 tests
```

| File                             | What it is                                                              |
| -------------------------------- | ----------------------------------------------------------------------- |
| `metered_execution/model.py`     | The settings a server publishes, canonical JSON, money.                 |
| `metered_execution/engine.py`    | The check before anything runs, and the executions kept. No protocol.   |
| `metered_execution/execution.py` | One execution: the calls, the budget, the receipt.                      |
| `metered_execution/sandbox.py`   | The program's process: QuickJS and nothing else.                        |
| `metered_execution/server.py`    | `MeteredExecution`, an SDK `Extension`: capability and the two methods. |
| `metered_execution/client.py`    | `run_program`, `get_execution`.                                         |
| `tests/`                         | `test_engine.py` for the rules, `test_protocol.py` for the wire.        |
| `examples/billing_server.py`     | A server over Streamable HTTP to try a client against.                  |
| `examples/atlas_live.py`         | This client against the INITE Atlas, which runs the TypeScript executor. |

## Server

```python
metered = MeteredExecution(Settings(dimensions={...}, effects=["read"]))
server = metered.serve(MCPServer("billing", extensions=[metered]))

@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def list_invoices(customerId: str) -> dict: ...
```

Programs reach the tools the server already has. A tool's effect class comes
from the annotations it publishes: `read_only_hint=True` is `read`;
`destructive_hint=False` is `write`; anything else, including none, is
`destructive`. A nested call goes through `MCPServer.call_tool`, so argument
validation and tool errors are what `tools/call` gives. `offered` keeps a tool
out of programs, `policy` gives one a price or an approval requirement, and
`caller_of` says whose execution it is.

## Client

```python
async with Client(url, extensions=[metered_execution()]) as client:
    result = await run_program(client, {"executionId": ..., "runtime": "javascript", "program": ..., "grant": ..., "budget": ...})
```

The host writes `grant` and `budget`. Only `program` comes from the model.

## How a program is held

Each program runs in a process of its own (`python -I sandbox.py`, empty
environment), started for it and ended with it: about 50 ms to start. The
process holds the interpreter and no tool, credential or budget; every
`tools.call` is a question to the server process over a pipe. At the wall-time
limit the server ends the process, whatever the program is doing. The
TypeScript reference, which asks its interpreter to stop, needed a second
enforcer for a loop of slow native calls; here that case is the same as any
other (`test_a_loop_of_slow_native_calls_is_stopped_on_time_too`).

## Checked against the TypeScript implementation

- **Python client, TypeScript server.** `examples/atlas_live.py` on the live
  Atlas, 2026-12-02: 11 nested calls, the receipt read back by `execution/get`
  equal to the one returned.
- **TypeScript client, Python server.** `../reference/examples/interop-python.ts`
  against `examples/billing_server.py`: output, effects, cost, refusals and
  error codes as the draft says, and every `argumentsDigest` equal to the one
  the TypeScript side computes for the same arguments.
- **Digests.** `canonical_json` gives the bytes `canonicalJson` gives on a
  value with exponents, negative zero, astral and lone-surrogate characters
  (`test_canonical_json_is_the_one_the_typescript_reference_writes`).

## What writing it a second time showed about the draft

- **"At least ES2023" is not free.** The QuickJS that has a maintained Python
  binding is ES2021. The library functions added since are filled in here
  (`at`, `Object.hasOwn`, `findLast`, `toSorted`, ...); the syntax is not:
  no top-level `await`, no class static blocks, no `#x in obj`.
- **`resultBytes` and `outputBytes` depend on who serializes.** They are sizes
  of JSON text, and two languages write the same number differently (`1.0`
  and `1`). This implementation writes numbers as ECMAScript does and takes
  the output's size from the text the program's own interpreter produced. The
  draft should say which serialization is measured.
- **`memoryBytes` cannot be both exact and cheap.** See below.

## Known limits

- Executions are stored in memory: a restart loses receipts, and a second
  process does not see them.
- `memoryBytes` is read when the program calls a tool, asks what is left, or
  answers. Between those moments the interpreter's own limit holds, a quarter
  above the budget; a program that catches the interpreter's out-of-memory
  error and frees the memory before the next reading is not stopped for it.
  It never holds more than that limit.
- No `computeUnits` dimension, no progress notifications.
- A process per program, no pool. Windows is untested.
- A tool's price is one fixed maximum per call.
- A tool that answers `input_required` fails the nested call with
  `protocol_error`: a program cannot be asked.
