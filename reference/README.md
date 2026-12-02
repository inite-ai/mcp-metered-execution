# Reference implementation: `ai.inite/metered-execution`

Implements revision 0.1.0 of [`../seps/0000-metered-execution.md`](../seps/0000-metered-execution.md)
on the official MCP TypeScript SDK (2.4.0), for protocol revision `2026-07-28`.

Prepared with AI assistance. Experimental; not for production.

```sh
npm install
npm test          # 28 tests
npm run typecheck
```

| File            | What it is                                                                 |
| --------------- | -------------------------------------------------------------------------- |
| `src/engine.ts` | Grant check, budget, QuickJS sandbox, receipt. No protocol.                |
| `src/server.ts` | `MeteredExecution`: capability, `execution/run`, `execution/get`, tools.   |
| `src/client.ts` | `runProgram`, `getExecution`.                                              |
| `test/`         | `engine.test.ts` for the rules, `protocol.test.ts` for the wire.           |
| `src/gateway.ts` | An executor whose tools live on another MCP server.                       |
| `examples/atlas-demo.ts` | One task on the live INITE Atlas MCP server, direct and as a program. |

## Server

```ts
const metered = new MeteredExecution(settings)          // once per process
metered.tool('list_invoices', { inputSchema, annotations: { readOnlyHint: true } }, handler)
const handler = createMcpHandler(() => metered.attach(new McpServer(info)))
```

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

## Known limits

- Executions are stored in memory: a restart loses receipts, and a second
  process does not see them.
- `memoryBytes` usage is sampled, not exact, and can pass the limit by up to a
  quarter before the program is stopped.
- No `computeUnits` dimension, no progress notifications.
- A tool's price is one fixed maximum per call.
