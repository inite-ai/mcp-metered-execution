# Reference implementation: `ai.inite/metered-execution`

Implements revision 0.1.0 of [`../seps/0000-metered-execution.md`](../seps/0000-metered-execution.md)
on the official MCP TypeScript SDK (2.4.0), for protocol revision `2026-07-28`.

Prepared with AI assistance. Experimental; not for production.

```sh
npm install
npm test          # 32 tests, the engine suite in-process and on worker threads
npm run typecheck
```

| File            | What it is                                                                 |
| --------------- | -------------------------------------------------------------------------- |
| `src/model.ts`  | The receipt's words, the settings a server publishes.                       |
| `src/engine.ts` | The check before anything runs, and the executions kept. No protocol.      |
| `src/execution.ts` | One execution: QuickJS sandbox, calls, budget, receipt.                 |
| `src/server.ts` | `MeteredExecution`: capability, `execution/run`, `execution/get`, tools.   |
| `src/client.ts` | `runProgram`, `getExecution`.                                              |
| `test/`         | `engine.test.ts` for the rules, `protocol.test.ts` for the wire.           |
| `src/isolated.ts`, `src/thread.ts` | The same executor with each program on its own thread.    |
| `src/quickjs.ts`, `src/spawn.ts`, `src/worker.ts` | This reference's interpreter build and how it starts a thread; a host passes its own. |
| `src/gateway.ts` | An executor whose tools live on another MCP server.                       |
| `examples/atlas-demo.ts` | One task on the live INITE Atlas MCP server, direct and as a program. |
| `examples/atlas-live.ts` | The same task with the program run by the Atlas itself (`execution/run` on the live door). |
| `examples/interop-python.ts` | This client against the Python implementation's server (`../python`). |
| `examples/evoru-live.ts` | The same shape of task on Evoru's server, which needs a signed-in caller (token read from a file). |

## Server

```ts
const metered = new MeteredExecution(settings)          // once per process
metered.tool('list_invoices', { inputSchema, annotations: { readOnlyHint: true } }, handler)
const handler = createMcpHandler(() => metered.attach(new McpServer(info)))
```

A server that does anything besides running programs passes
`new MeteredExecution(settings, callerOf, { isolated: true })`. Each program
then runs on its own worker thread: a program that computes without calling a
tool does not hold the thread that serves requests, and one the interpreter
cannot interrupt is ended from outside one second after its wall time, with a
receipt built from the last state the thread reported. Tools still run on the
main thread. The engine's tests run in both modes.

A tool's effect class comes from its annotations: `readOnlyHint: true` is
`read`; `destructiveHint: false` is `write`; anything else, including no
annotations, is `destructive`.

## Client

```ts
const client = new Client(info, { capabilities: meteredExecutionCapability, versionNegotiation: { mode: 'auto' } })
const result = await runProgram(client, { executionId, runtime: 'javascript', program, grant, budget })
```

The host writes `grant` and `budget`. Only `program` comes from the model.

## Scripted comparison

`npx tsx examples/atlas-demo.ts` lists a shelf of the INITE Atlas and reads
each card, first as the separate calls a model would make, then as one
metered program through the gateway. No model is involved, so it shows what
crosses into context and nothing about whether a model writes the program
well. One run on 2026-12-02 (11 calls):

|         | model round trips | chars into context |
| ------- | ----------------- | ------------------ |
| direct  | 11                | 10,054             |
| program | 1                 | 1,851              |

The 12 tool definitions (16,456 chars) are in context either way. Wall time
is printed but is not comparable: the second pass hits a warm server.

## Taking it into a host

`model.ts`, `engine.ts`, `execution.ts`, `isolated.ts` and `thread.ts` import
nothing from the MCP SDK and are written for an older compile target (no `#`
fields, no bigint literals), with no function over 150 lines. A host copies
them and supplies two things: the interpreter (`MeteredExecutor`'s `load`) and
how a thread starts (`IsolatedExecutor`'s `spawn`). INITE Atlas does this with
QuickJS as a single file and a thread started from a bundled string, on a
server that does not use the SDK.

## Known limits

- Executions are stored in memory: a restart loses receipts, and a second
  process does not see them.
- `memoryBytes` usage is sampled, not exact, and can pass the limit by up to a
  quarter before the program is stopped.
- `computeUnits` counts QuickJS's interrupt polls: about five thousand jumps
  or calls to a unit, and nothing for the work inside one built-in call.
  The count is the same on every run; it has been compared across two
  builds of one version of the interpreter, not across versions.
- No progress notifications.
- In isolated mode every execution starts a thread and loads the interpreter
  again, about 40 ms; there is no pool. An execution whose thread had to be
  ended reports as `unknown` any call that finished after the thread's last
  report.
- A tool's price is one fixed maximum per call.
