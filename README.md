# MCP Metered Execution

A proposal for a Model Context Protocol extension, `ai.inite/metered-execution`,
with a reference implementation.

A client hands an MCP server a short program that calls the server's tools,
together with a **grant** (which tools, which classes of side effect) and a
**budget** (time, tool calls, output size, memory, money). The server runs the
program in a sandbox, enforces both, and returns the output with an
**execution receipt**: what was consumed, which calls were dispatched, and
which side effects were applied before the program ended, however it ended.

- [`seps/0000-metered-execution.md`](seps/0000-metered-execution.md): the
  draft, in SEP format (Extensions Track), written against protocol revision
  `2026-07-28`.
- [`seps/0000-paid-calls.md`](seps/0000-paid-calls.md): a second draft,
  `ai.inite/paid-calls`: how a server charges for a call and how a client
  caps what a call may cost. Revision 0.3 targets MCP `2026-07-28`.
  The payment challenge is specific to this draft.
- [`reference/`](reference/): server and client on the official TypeScript
  SDK, with tests.
- [`python/`](python/): the same on the official Python SDK, a second
  implementation written from the draft and checked against the first.
- [`bench/`](bench/): an evaluation against direct calls and against tool
  search, with every episode of the run.
- [`verify/`](verify/): `node verify/paid-call.mjs bundle.json` checks one
  paid call from what the buyer kept (the seller's signed offer and receipt,
  the terms, the answer), and with `--rpc` against the chain. No dependencies.

## Paid calls console

Run **`npm start`** from the repository root with Node.js 22+ and npm.
Use `/agent` to sign in with a saved agent key and read its wallet.
`/agent register` publishes a new DID and opens a live wallet on first use.
For a rehearsal without an account, use `/demo` with disposable funds
or `/fork` on a local Base fork. Use `/proposals` to discuss
[paid MCP recovery](seps/0000-paid-calls.md#recovery-after-dispatch-proposal-for-discussion)
without running a seller. Try `/run 9d` for a lost reply followed by a new price.
`/run scope` shows why an empty ledger can still admit a late write.
`/run 9457` separates HTTP diagnostics from the signed MCP offer.
`/run held` tests a pending instruction across two client restarts.
`/run 53-57` exercises two agents sharing a user wallet and a crash during handoff.
`/run 58-61` covers eight workers, two more crash points and result access.
`/run stale` reproduces two charges when workers rely on a stale approval.
Compare with `/run race` under the same budget.
`/run window` compares an interrupted and a complete search of the same prefix.
`/run all` covers 58 checks and five draft
models. `/limits` lists reproduced limitations. `/check` verifies a separate saved Base transaction offline.
Compare `/mcp 7` with `/mcp 9` to follow one `operationKey` through a lost reply.
Use `/inspect 5` for the roles of the RPC id, HTTP header and signed nonce.
Press `/` to browse commands. Dependencies are prepared automatically.

[Console guide](demo/README.md) · [Инструкция на русском](demo/GUIDE.ru.md) · [Памятка к FSIG 17 декабря](demo/FSIG-2026-12-17.ru.md)

## Status

Pre-draft, revision 0.3.0 (0.2.0 added prepared calls; 0.3.0 adds standing
grants, for executions an event starts with nobody there; both experimental). This is an unofficial, vendor-prefixed extension
under SEP-2133. It has not been submitted to the MCP project, has no sponsor,
and is not endorsed by anyone.

On tasks that need many tool calls, a program cost about a sixth of what tool
search followed by direct calls cost, and took about a fifth of the model
time; on single lookups it was no better. [`bench/README.md`](bench/README.md)
has the tables and what they do not show.

The draft and the reference implementation were prepared with AI assistance.

## Why

Server-side "code mode" ships today as ordinary tools with private contracts.
In the implementations we read, limits exist but a client cannot see or set
them, the model writes every argument including any limit, a program that
fails halfway reports an error string and nothing about the writes it already
made, and usage is not reported. The draft's Motivation section gives the
details and the prior art.

## Feedback

Issues are open. The questions we most want answered are listed under "Open
Questions" in the draft.

## License

Apache-2.0.

Author: Mikhail Savchenko ([mikefluff.com](https://mikefluff.com)), INITE.
