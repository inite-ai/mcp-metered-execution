# SEP-0000: Metered Execution Extension

| Field       | Value                                                              |
| ----------- | ------------------------------------------------------------------ |
| SEP         | 0000 (unassigned; the number is the PR number)                     |
| Title       | Metered Execution Extension                                        |
| Status      | Pre-draft. Not submitted. No sponsor.                              |
| Type        | Extensions Track                                                   |
| Created     | 2026-12-02                                                         |
| Author(s)   | Mikhail Savchenko (mikefluff.com), INITE                           |
| Sponsor     | None yet                                                           |
| Extension   | `ai.inite/metered-execution` (unofficial, vendor-prefixed)         |
| Revision    | 0.3.0 (adds standing grants, experimental; 0.2.0 added prepared calls), protocol revision `2026-07-28` |

> **Disclosure.** This draft and its reference implementation were prepared
> with AI assistance. The Evaluation section says what was measured and what
> was not.

## Abstract

This extension lets a client hand an MCP server a short program that calls
the server's tools, together with two things the client decides and the
program cannot change: a **grant** (which tools the program may call and
which classes of side effect it may cause) and a **budget** (how much wall
time, how many tool calls, how many output bytes, how much compute, how much
money). The server runs the program in a sandbox, enforces both, and returns
the program's output with an **execution receipt**: what was consumed, which
nested calls were dispatched, and which side effects were applied before the
program ended, however it ended.

The extension does not standardize a sandbox, a discovery mechanism or a
tool-search method. It standardizes the contract around an execution: what is
asked for, what is allowed, what it may cost, and what is reported afterwards.

## Motivation

Programmatic tool calling ("code mode") is established practice. The client
best-practices guide describes it as a host-side pattern in which "the model
writes code that calls tools" and notes that it "requires clients to
implement a sandbox environment". Server-side variants ship today as ordinary
tools with private contracts: Cloudflare's `codeMcpServer()` and
`openApiMcpServer()` (`code`, `search`, `execute`), and FastMCP's CodeMode
transform (`search`, `get_schema`, `execute`).

Reading those implementations side by side shows what is missing. None of
this is a criticism of them; each is marked experimental by its authors.

1. **Limits exist and are invisible.** Cloudflare's executor has a 60 s
   default timeout and truncates text at roughly 6,000 tokens; FastMCP caps an
   execution at 50 tool calls and 100 MB by default. A client cannot read any
   of these, cannot ask for less, and cannot tell which one ended a run.
2. **The model writes its own limits, or nobody does.** When execution is a
   tool, every argument comes from the model. There is no place for the host
   to say "this program may read, may not write, and may spend at most five
   cents" in a way the model cannot edit.
3. **Partial failure is unreported.** A program makes seven writes and throws
   on the eighth. The caller receives an error string. Cloudflare's own
   documentation says "Truncation does not reduce API work already
   performed." Neither MCP wrapper returns a record of the nested calls.
   (Cloudflare's separate runtime API does keep a call log with `applied`,
   `pending`, `reverted` and `error` states, which shows the need is real; it
   is not exposed through MCP.)
4. **Usage is unreported.** No implementation returns what an execution
   consumed.

The same gaps recur in the specification repository as separate threads:
per-call budgets for sampling with a typed `budget_exceeded` failure
(discussion #2736), a portable execution record for multi-step workflows
(discussion #2493), effect receipts with a `failed_after_effects` disposition
(agents-ig PR #31), lost responses on mutating calls (issue #3394), and cost
metadata on tools (experimental-ext-tool-annotations PR #11). Each addresses
one call. A program is the unit where they meet, because a program is where
one request turns into many calls that no model and no person sees one by one.

### Why server-side at all

The official guidance places the sandbox in the host, and that remains the
right default for a host that has one. A server-side contract is worth having
for three cases the host-side pattern does not cover:

- **Hosts with no sandbox.** Most MCP clients cannot run untrusted code. For
  them, code mode exists only if a server offers it.
- **Data locality.** In a host-side loop every intermediate result crosses the
  wire to the host. When the tools are in-process on the server, or the server
  is a gateway in front of many upstream servers, running the program beside
  the tools removes those round trips.
- **Accounting at the source.** Only the party executing the calls can state
  what was dispatched and what it cost. A receipt produced anywhere else is a
  reconstruction.

The receipt and budget shapes defined here do not depend on where the code
runs. A host-side broker could emit the same receipt; see Open Questions.

## Design Principles

1. **The host sets the limits, the model writes the program.** Grant and
   budget are request parameters outside the program. Nothing the program does
   can widen them.
2. **A limit the server cannot enforce is refused, never ignored.**
3. **Once anything was dispatched, the answer is a receipt.** A failed program
   is a result, not a protocol error, for the reason tool execution errors are
   results: the caller needs the detail to decide what to do next.
4. **Unknown is a valid answer.** A call that was dispatched and whose outcome
   was never observed is reported as unknown, not guessed.
5. **A grant never adds authority.** It narrows what the caller could already
   do with `tools/call`.
6. **Stay out of discovery.** How a client learns which tools exist is the
   business of `tools/list` and of whatever the Progressive Disclosure Working
   Group recommends. A program names its tools.

## Specification

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are to be read as in
RFC 2119.

### Extension identifier

`ai.inite/metered-execution`. This is an unofficial extension under SEP-2133.
If it is ever adopted officially, the identifier follows SEP-3392.

### Capability negotiation

A server declares the extension in the `server/discover` result:

```json
{
  "capabilities": {
    "tools": {},
    "extensions": {
      "ai.inite/metered-execution": {
        "runtimes": ["javascript"],
        "dimensions": {
          "wallTimeMs":   { "max": 30000, "default": 10000 },
          "toolCalls":    { "max": 100,   "default": 20 },
          "outputBytes":  { "max": 65536, "default": 16384 },
          "memoryBytes":  { "max": 67108864 },
          "computeUnits": { "max": 100000, "default": 2000, "unit": "quickjs-interrupt", "price": "0.000001" },
          "cost":         { "max": "1.00", "currency": "USD" }
        },
        "effects": ["read", "write"],
        "trace": ["none", "digest", "full"],
        "receiptTtlMs": 86400000,
        "maxProgramBytes": 65536
      }
    }
  }
}
```

| Field             | Meaning                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `runtimes`        | Runtime profiles the server runs. `javascript` is defined below; others use a vendor-prefixed name.  |
| `dimensions`      | Every budget dimension the server meters, with its ceiling (`max`) and the value used when a request omits it (`default`; if absent, `max`). |
| `effects`         | Effect classes the server is willing to let a program cause. A server that offers only `read` runs read-only programs. |
| `trace`           | Trace levels the server can produce.                                                                 |
| `receiptTtlMs`    | How long a finished execution's result stays retrievable with `execution/get`.                       |
| `maxProgramBytes` | Largest program source accepted, in UTF-8 bytes.                                                     |

A server MUST meter `wallTimeMs`, `toolCalls` and `outputBytes`. Other
dimensions are optional. A server MUST NOT list a dimension it does not
enforce.

A client declares the extension per request with an empty settings object in
`params._meta["io.modelcontextprotocol/clientCapabilities"].extensions`. A
server MUST reject `execution/run` and `execution/get` from a client that did
not declare it, with `-32021` (`MISSING_REQUIRED_CLIENT_CAPABILITY`).

On a protocol revision that negotiates once per session (`2025-11-25` and
earlier), the same two objects travel in `initialize`: the server's settings
in the result's `capabilities.extensions`, the client's empty object in the
request's. A server that keeps no session MAY answer `-32601` to such a
client instead.

### Effect classes

The server assigns every tool exactly one effect class:

| Class         | Meaning                                              | Core annotation it corresponds to                        |
| ------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| `read`        | Does not modify its environment.                     | `readOnlyHint: true`                                     |
| `write`       | Modifies its environment, additively only.           | `readOnlyHint: false`, `destructiveHint: false`          |
| `destructive` | May update or remove what exists.                    | `readOnlyHint: false`, `destructiveHint: true`           |

The class a server enforces MUST agree with the annotations it publishes for
the tool. A tool with no annotations is `destructive`, which is what the core
defaults say. The classes are ordered `read` < `write` < `destructive`; they
are listed individually in a grant and one does not imply another.

Core annotations are hints that clients are told not to trust from untrusted
servers. Here the classification is not a hint to the client: it is the rule
the server enforces against the program. A server that misclassifies its own
tool has a bug the receipt will show.

### Running a program: `execution/run`

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "execution/run",
  "params": {
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {
        "extensions": { "ai.inite/metered-execution": {} }
      }
    },
    "executionId": "0f8b6c1e-6a52-4f0b-9d5e-3b1f6f1f2a10",
    "runtime": "javascript",
    "program": "export default async ({ tools, input }) => { /* ... */ }",
    "input": { "status": "overdue" },
    "grant": {
      "effects": ["read", "write"],
      "tools": {
        "list_customers": {},
        "list_invoices": { "maxCalls": 50 },
        "send_reminder": { "maxCalls": 3 }
      }
    },
    "budget": {
      "wallTimeMs": 8000,
      "toolCalls": 60,
      "outputBytes": 8192,
      "cost": { "amount": "0.05", "currency": "USD" }
    },
    "trace": "digest"
  }
}
```

| Param         | Required | Meaning                                                                                       |
| ------------- | -------- | --------------------------------------------------------------------------------------------- |
| `executionId` | yes      | Chosen by the client, unique per execution. A UUID is RECOMMENDED.                            |
| `runtime`     | yes      | One of the server's `runtimes`.                                                               |
| `program`     | yes      | Program source, as the runtime profile defines it.                                            |
| `input`       | no       | Any JSON value, handed to the program. Lets a host pass data without splicing it into source. |
| `grant`       | yes      | What the program may do. See below.                                                           |
| `budget`      | no       | Per-dimension limits. An omitted dimension takes the server's `default`.                      |
| `trace`       | no       | `none`, `digest` or `full`. Default `digest`.                                                 |

#### Grant

`grant.tools` maps a tool name to its constraints. A program can call only
the tools named there. `maxCalls`, if present, caps calls to that tool within
this execution. `grant.effects` lists the effect classes the program may
cause; if omitted it is `["read"]`.

Before running anything, the server MUST check the grant and reject the
request (see Errors) if:

- a named tool does not exist or the caller is not authorized to call it
  directly;
- a named tool's effect class is absent from `grant.effects`;
- `grant.effects` contains a class absent from the server's `effects`.

Because the grant names its tools, this check is complete before the first
instruction runs: a program cannot fail halfway for asking for a class nobody
granted.

A nested call is subject to every access control a direct `tools/call` from
the same caller would be. The grant narrows; it never adds.

#### Budget

Dimensions defined by this revision:

| Dimension      | Unit                         | Counts                                                                 | Enforced            |
| -------------- | ---------------------------- | ---------------------------------------------------------------------- | ------------------- |
| `wallTimeMs`   | milliseconds                 | Elapsed time while the program is running or waiting on a nested call. | by interruption     |
| `toolCalls`    | calls                        | Nested calls dispatched, whatever their outcome.                       | before dispatch     |
| `outputBytes`  | bytes                        | The program's output, serialized as UTF-8 JSON.                        | at completion       |
| `memoryBytes`  | bytes                        | Peak sandbox memory.                                                   | by interruption     |
| `computeUnits` | named by the server's `unit` | Work the runtime counts and a clock does not: see Compute units.          | before the unit     |
| `cost`         | decimal string + ISO 4217    | What the server charges for nested calls and for the execution itself. | before dispatch     |

##### Compute units

A tool call has a price a server can state. The computation between calls
does not: a program may loop twice or two million times. Time is the
obvious measure and the wrong one to charge by, because no two runs take
the same time and nobody can check it. `computeUnits` is the measure that
can be checked.

- **A unit is counted by the runtime, not by a clock.** The same program,
  with the same input and the same tool results, MUST use the same number
  of units on every run and every machine. A server that cannot promise
  that MUST NOT offer the dimension.
- **`unit` names what is counted**, exactly enough for someone else to
  count it: the interpreter and its counter. The capability carries it
  (`"unit": "quickjs-interrupt"`). A receipt's `usage.computeUnits` is then
  a claim that can be tested by running the program again in that
  interpreter with the same tool results. A receipt of this revision does
  not carry the results (it carries their sizes), so a caller who means to
  test it has to have kept them; see the open questions.
- **`price`, if present, is what one unit costs**, a decimal string in the
  currency of `cost`. `usage.cost` is then the prices of the calls plus
  `usage.computeUnits` times `price`, and a caller can add it up from the
  receipt. Without `price` the units are a limit and cost nothing.
- **A unit is refused before it is counted.** `usage.computeUnits` never
  exceeds the limit, and where units are sold `usage.cost` never exceeds
  the cost limit: a payment signed for a ceiling is never settled above it
  because of computation.
- **Where units and the clock would both stop a program, the units are
  named**, so the same program ends the same way everywhere.
- **`wallTimeMs` stays a limit and SHOULD NOT be a price.** It bounds what
  units do not see.

What units do not see is real. A counter in an interpreter sees the
program's own jumps and calls; it does not see the work inside one built-in
call. In the reference, a program that builds a string of five megabytes
with one call uses the units of a program that does nothing. `memoryBytes`,
`outputBytes` and `wallTimeMs` bound that work; they do not price it. An
exact count (every instruction of the interpreter itself, as WebAssembly
runtimes count fuel) is the stronger form and is an open question.

Rules:

- The server MUST reject a request whose budget names a dimension the server
  did not advertise, or a `cost.currency` other than the advertised one.
- A requested value above the server's `max` is lowered to `max`. The receipt
  states the limits actually applied.
- For a dimension enforced **before dispatch**, the server MUST NOT dispatch a
  call that would take consumption past the limit. For `cost`, a call whose
  price is not known in advance MUST NOT be dispatched unless its maximum
  price fits in what remains. These dimensions are never overshot.
- For a dimension enforced **by interruption**, the server MUST stop the
  program promptly after the limit is passed. Reported usage MAY exceed the
  limit by the amount it took to stop.
- Exhausting any dimension ends the execution. The program cannot catch it.
  A program that wants to stop early reads what remains (see the runtime
  profile).
- Output larger than `outputBytes` is not truncated. The execution ends
  `budget_exhausted` with no output, since a prefix of a JSON document is not
  a usable value.

### Result

`execution/run` answers with a result whenever the grant check passed, however
the program ended:

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "result": {
    "resultType": "complete",
    "executionId": "0f8b6c1e-6a52-4f0b-9d5e-3b1f6f1f2a10",
    "status": "failed",
    "error": {
      "reason": "program_error",
      "message": "TypeError: Cannot read properties of undefined (reading 'email')",
      "seq": 5
    },
    "receipt": {
      "disposition": "failed_after_effects",
      "programDigest": "sha256:9a1c...e07b",
      "limits": {
        "wallTimeMs": 8000, "toolCalls": 60, "outputBytes": 8192,
        "cost": { "amount": "0.05", "currency": "USD" }
      },
      "usage": {
        "wallTimeMs": 1840, "toolCalls": 5, "outputBytes": 0,
        "cost": { "amount": "0.012", "currency": "USD" }
      },
      "effects": { "applied": 2, "unknown": 0, "notApplied": 0 },
      "trace": "digest",
      "calls": [
        { "seq": 1, "tool": "list_customers", "effect": "read",  "outcome": "ok", "argumentsDigest": "sha256:41f0...", "durationMs": 310, "resultBytes": 4212 },
        { "seq": 2, "tool": "list_invoices",  "effect": "read",  "outcome": "ok", "argumentsDigest": "sha256:77ab...", "durationMs": 205, "resultBytes": 911 },
        { "seq": 3, "tool": "send_reminder",  "effect": "write", "outcome": "ok", "applied": "yes", "argumentsDigest": "sha256:0c3d...", "durationMs": 480, "resultBytes": 64 },
        { "seq": 4, "tool": "list_invoices",  "effect": "read",  "outcome": "ok", "argumentsDigest": "sha256:b2e9...", "durationMs": 198, "resultBytes": 1033 },
        { "seq": 5, "tool": "send_reminder",  "effect": "write", "outcome": "ok", "applied": "yes", "argumentsDigest": "sha256:5d10...", "durationMs": 455, "resultBytes": 64 }
      ]
    }
  }
}
```

#### `status`

| Status             | Meaning                                                                       |
| ------------------ | ----------------------------------------------------------------------------- |
| `completed`        | The program returned. `output` holds its value.                               |
| `failed`           | The program did not compile, threw, or was stopped by an internal fault.      |
| `budget_exhausted` | A budget dimension ran out. `error.dimension` names it.                       |
| `cancelled`        | The client cancelled the request.                                             |
| `running`          | Returned only by `execution/get`: the execution has not ended.                |

`output` is present only when `status` is `completed`. `error` is present for
`failed` and `budget_exhausted`:

| `error.reason`         | When                                                                      |
| ---------------------- | ------------------------------------------------------------------------- |
| `compile_error`        | The source was not a valid program for the runtime.                       |
| `program_error`        | The program threw and did not catch.                                      |
| `permission_denied`    | An uncaught failure from calling a tool outside the grant, or past its `maxCalls`. |
| `approval_required`    | An uncaught failure from calling a tool that needs approval the grant does not carry. |
| `budget_exhausted`     | With `dimension`.                                                         |
| `internal`             | The server's fault.                                                       |

`error.seq`, when present, is the last nested call dispatched before the
failure.

#### Receipt

A server MUST include `receipt` in every `execution/run` and `execution/get`
result.

- `disposition` summarizes the execution for a caller that reads nothing
  else. It is absent while `status` is `running`:

  | Disposition            | Meaning                                                                        |
  | ---------------------- | ------------------------------------------------------------------------------ |
  | `completed`            | Status is `completed`.                                                         |
  | `not_executed`         | Ended before any nested call was dispatched.                                   |
  | `failed_no_effects`    | Did not complete; every dispatched call was `read`, or is known not applied.   |
  | `failed_after_effects` | Did not complete; at least one `write` or `destructive` call is applied or unknown. |

  The vocabulary follows the call statements drafted in agents-ig PR #31, so
  one reader can handle both.

- `limits` are the limits applied, after defaults and ceilings. `usage` is
  consumption in the same dimensions. Both MUST list every dimension the
  server meters for this execution.

- `effects` counts dispatched calls whose class is not `read`, by whether the
  effect took place: `applied`, `unknown`, `notApplied`.

- `calls` lists nested calls in dispatch order. `seq` starts at 1. At trace
  level `none` the list is omitted and the counts above still stand.

  | Field             | Present              | Meaning                                                                 |
  | ----------------- | -------------------- | ----------------------------------------------------------------------- |
  | `seq`             | always               | Order in which the program made the call, counting denied calls.        |
  | `tool`            | always               | Tool name.                                                              |
  | `effect`          | tool is in the grant | The tool's effect class.                                                |
  | `outcome`         | always               | `ok`; `tool_error` (a result with `isError: true`); `protocol_error`; `denied` (refused before dispatch); `unknown` (dispatched, outcome never observed). |
  | `applied`         | class is not `read`  | `yes`, `no` or `unknown`. See below.                                    |
  | `argumentsDigest` | `digest`, `full`     | `sha256:` of the arguments as RFC 8785 canonical JSON.                  |
  | `arguments`       | `full`               | The arguments.                                                          |
  | `durationMs`      | when observed        | Time from dispatch to outcome.                                          |
  | `resultBytes`     | when observed        | Size of the result handed to the program.                               |
  | `cost`            | when metered         | What this call cost.                                                    |

  A receipt never contains tool results.

- **`applied`.** For a call that is not `read`: `yes` when `outcome` is `ok`;
  `unknown` when `outcome` is `unknown`; for `tool_error` and
  `protocol_error`, `no` only if the server knows the effect did not take
  place, otherwise `unknown`. A `denied` call was never dispatched, is `no`,
  and does not count toward `toolCalls`.

- `programDigest` is `sha256:` of the program source as UTF-8.

- A receipt is a statement by the server. Signing it is out of scope; a
  server MAY carry a signature in the receipt's `_meta`.

### Retrieving an execution: `execution/get`

```json
{ "jsonrpc": "2.0", "id": 8, "method": "execution/get",
  "params": { "executionId": "0f8b6c1e-6a52-4f0b-9d5e-3b1f6f1f2a10" } }
```

The result has the shape of an `execution/run` result. `execution/get` never
runs anything.

This is how a client learns what happened when it did not get the answer: the
response was lost, the client timed out, or it cancelled. On Streamable HTTP,
cancelling means closing the response stream, so the receipt of a cancelled
execution can only be fetched afterwards.

- A server MUST keep the result of an execution for at least `receiptTtlMs`
  after it ends, and MUST record an execution before dispatching its first
  nested call.
- A server MUST answer only the caller whose authorization started the
  execution.
- A second `execution/run` with an `executionId` the server already holds MUST
  NOT run anything and MUST be rejected with reason `duplicate_execution`.

### Approval

A server MAY require a user's approval before a tool is called, by its own
policy. A program runs unattended, so approval is given in the grant, before
the execution starts:

```json
"send_reminder": { "maxCalls": 3, "approved": true }
```

`approved: true` is the host's statement that the user agreed to this tool
being called by this program, up to `maxCalls` times. A host MUST NOT set it
without that agreement, and SHOULD set `maxCalls` whenever it sets `approved`.

A call to a tool that requires approval and is not marked `approved` is
refused inside the program with `outcome: "denied"`. The program may catch the
refusal and continue. The receipt's `calls` then show which tools need
approval, and the host can ask the user and run again.

### Prepared calls (experimental, revision 0.2.0)

An approval in the grant covers every call a program will make of a tool, with
arguments nobody has seen yet. That is the blanket approval the client best
practices warn against, and a server that binds a confirmation to one exact
request cannot honour it at all. A prepared call is the other way round: the
program decides what to write and does not write it.

A grant MAY name a tool for preparing only:

```json
"send_reminder": { "prepare": true, "maxCalls": 50 }
```

- A tool named with `prepare: true` needs no effect class in the grant.
  `tools.call` of it is refused with `prepare_only`. `maxCalls` bounds how
  often it is prepared.
- `tools.prepare(name, args)` dispatches nothing. It resolves to
  `{ prepared, hash }`, and the receipt gets one entry in `prepared`:

```json
{
  "id": "p1",
  "tool": "send_reminder",
  "effect": "write",
  "arguments": { "invoiceId": "inv-c1" },
  "terms": {
    "tool": "send_reminder",
    "argumentsHash": "sha256:…",
    "executionId": "exec-1",
    "amount": "0.004",
    "currency": "USD"
  },
  "hashAlg": "sha-256-jcs",
  "hash": "…64 hex…"
}
```

- `prepared` is in the receipt at every trace level, with the arguments whole:
  it is what somebody decides on.
- `terms` has only string members and `hash` is SHA-256 over their RFC 8785
  form, hex. `amount` and `currency` are there when the tool has a price.
  These are the members and the hash of the payment terms proposed in the
  Financial Services IG (issue 22): a call that costs money and a call that
  needs a yes are the same object.
- `execution/commit` with `{ executionId, prepared, hash }` makes that call,
  with the caller's own authorization for the tool, as `tools/call` would.
  The server MUST refuse a hash that is not the prepared call's
  (`hash_mismatch`), a call the execution did not prepare
  (`unknown_prepared_call`) and an execution that did not complete
  (`execution_not_completed`).
- A prepared call is made at most once. A second commit of it MUST NOT run
  the tool. It answers what the first one did, with `replayed: true`, so a
  caller that lost the answer can ask again. Two commits that arrive together
  make one call.
- The result carries `outcome`, `applied`, `committedAt` and the tool's
  `result`.

#### Soft run, then commit

A program that composes writes is making an operation the server never
defined, and the server's invariants hold inside one call, not across a list
of them. So a prepared call is not only written down. Where the tool allows
it, it is run without its effect first, the way a transaction is simulated
before it is signed.

- A server MAY be able to simulate a tool: run it without applying anything
  and answer what it would return, with `basis`, an opaque string that
  identifies the state the answer rests on (a version, an ETag).
- `tools.prepare` of such a tool simulates the call. It resolves to
  `{ prepared, hash, result }`, where `result` is what the call would return,
  so the program can go on from the result of a write it has not made. Later
  simulated calls of the same execution MAY see the earlier ones.
- A call that would fail is rejected to the program with `would_fail` and is
  not recorded.
- The prepared call carries `simulated` (the result) and `terms.basis`. The
  hash therefore covers the state the call was simulated on: what is approved
  is this call on that state.
- On commit the server MUST refuse, with reason `stale` and the ids in
  `data.prepared`, a call whose basis is no longer current or that would now
  fail. Nothing is applied.
- `execution/commit` without `prepared`, with `hash` equal to the receipt's
  `preparedHash` (SHA-256 over the calls' hashes, in order, joined by a line
  feed), commits the list. The server MUST check every call that is still to
  be made before applying any, and refuse the whole list as `stale` if one
  fails the check. It then makes the calls in order and stops at the first
  that does not succeed; the result lists `committed` and `notCommitted`.
- Calls that depend on each other (two charges of one balance) are current
  only as a list: committing the first by itself makes the second stale.

A server says in its settings what a commit of a list is: `"commit":
"atomic"` or `"commit": "checked"`.

- `atomic`: the server runs the check and every call inside one transaction
  of its own. Nothing can change between the check and the calls, and a call
  that does not succeed undoes the ones before it. The result has `atomic:
  true`; when the list was undone, `committed` is empty and `rolledBack`
  names the call that did not succeed and carries its result. A list that
  was undone or refused MAY be committed again. A list of which some calls
  were already committed one by one is refused (`partly_committed`).
- `checked`: the check, then the calls in order, as described above. Between
  the check and a call the state can still change, and then the tool's own
  refusal is the last line. The result has `atomic: false`.

A simulation need not be a second implementation of the tool. A server
whose effects are all inside one database can run the real call in a
transaction and roll it back, and can keep no state between the soft run and
the commit: the caller sends the calls again and the hash, recomputed under
the locks, proves they are the same calls on the same state. INITE Billing
does this for credit charges (`prepare_charges`, `commit_charges`; pull
request 339 of inite-ai/inite-billing-service).

Atomic covers what the server's transaction covers. An effect outside it (a
message sent, a payment at another provider) is not undone by a rollback, so
a tool with such an effect MUST NOT be committed as part of an atomic list
unless the effect is deferred until the transaction commits (an outbox).

What this does not do: a tool that cannot be simulated is prepared blind, as
before, and its result is not known to the program. The description a person
is shown is still the host's rendering of `tool`, `arguments` and
`simulated`; a server-authored summary inside `terms` would put what is
approved fully under the hash.

This revision does not pause an execution to ask. The multi round-trip
mechanism is defined for `tools/call`, `prompts/get` and `resources/read`
only, and the official TypeScript SDK (2.4.0) rejects an `input_required`
result from any other method. See Open Questions.

### Standing grants (experimental, revision 0.3.0)

An execution can be started by an event, with nobody there. The Events
extension (SEP-3415, `io.modelcontextprotocol/events`) delivers the event and
leaves the rest to the application: it says that event payloads are untrusted
data, that "receipt of an event does NOT constitute authorization to act", and
that clients SHOULD evaluate policy between receipt and action, without
defining one. A standing grant is such a policy, in the terms this extension
already has.

The one moment somebody is there to decide is when the subscription is made.
`execution/grant` records that decision:

```json
{
  "standingId": "sub-payment-failed",
  "runtime": "javascript",
  "program": "export default async ({ tools, input }) => { … }",
  "grant": { "tools": { "list_invoices": {}, "send_reminder": { "prepare": true } } },
  "budget": { "toolCalls": 10, "cost": { "amount": "0.05", "currency": "USD" } },
  "window": { "ms": 86400000, "runs": 20, "cost": { "amount": "0.50", "currency": "USD" } },
  "validUntil": "2027-01-01T00:00:00Z"
}
```

- The server MUST refuse a standing grant that could apply an effect
  (`unattended_effect`): `grant.effects` may name `read` only, a tool of any
  other class MUST be named with `prepare: true`, and `approved` MUST NOT be
  set. What an event-started program wants to change waits in its receipt as
  prepared calls, and is committed by whoever decides, as above. The time
  between the two can be long, which is what the `stale` check is for.
- The result carries `terms` and `hash`. `terms` has only string members
  (`standingId`, `programDigest`, `grantHash`, `budgetHash`, `windowMs`,
  `maxRuns`, and `amount`, `currency`, `validUntil` when given) and `hash` is
  SHA-256 over their RFC 8785 form, as for a prepared call. What a person
  agreed to is that hash.
- `execution/wake` with `{ standingId, hash, event: { eventId, name?, data? } }`
  starts the standing program once for that event. The program's `input` is
  `{ event }`. The event is data: nothing in it can change the program, the
  grant or the budget, and it never reaches a model on this path.
- An event is run at most once. Events are delivered at least once; a second
  `execution/wake` with the same `eventId` MUST NOT start a run and answers
  what the first did, with `replayed: true`. Two that arrive together start
  one run. A server MUST remember an `eventId` for at least `window.ms`.
- At most `window.runs` runs may start in any `window.ms` milliseconds; a
  further event is refused with `window_exhausted` and `data.retryAfterMs`,
  and starts nothing, so it may be delivered again. With `window.cost`, each
  run's `cost` limit is the lesser of `budget.cost` and what the window has
  left, counting the limits of runs still in flight; the window cannot be
  overspent.
- `execution/revoke` ends it: later events are refused with
  `standing_revoked`. After `validUntil` they are refused with
  `standing_expired`. A repeat of an event that already ran is still answered.
- `execution/pending` lists, per event, the prepared calls of this grant's
  runs that the server still keeps, with the `preparedHash` a commit names.
- The result of `execution/wake` is `{ standingId, hash, eventId,
  executionId, replayed, execution }`, where `execution` is the result of
  `execution/run`. The `executionId` is derived from the grant's hash and the
  `eventId`, so `execution/get` and `execution/commit` work on it unchanged.
- A program that cannot settle an event returns an object with an
  `attention` member. The result of `execution/wake` then carries it as
  `attention`. It is the program's request that something with judgement (a
  model, a person) look at this event; what is woken for it is the caller's
  decision. It is written by the program from the event and from what it
  read, so it is no more trusted than they are.

Who calls `execution/wake` is not fixed. A client that received the event
through the Events extension can; so can the server itself, when the event
source and the tools are the same server, and then no client has to be
running for the event to be handled.

What this does not do: it does not schedule anything (a timer is not an
event here), and a prepared
call is lost when the server stops keeping its execution (`receiptTtlMs`),
which is short for decisions a person makes hours later.

### Cancellation and progress

Cancellation follows the base protocol: closing the response stream on
Streamable HTTP, `notifications/cancelled` on stdio. On cancellation the
server MUST stop dispatching nested calls. A call in flight is recorded with
the outcome the server observes, or `unknown`. The result stays available
through `execution/get` with status `cancelled`.

If the request carried a `progressToken`, the server MAY send
`notifications/progress`, with `progress` set to the number of nested calls
dispatched.

### Runtime profile: `javascript`

The program is the source of one ECMAScript module whose default export is an
async function taking one argument:

```js
export default async ({ tools, input, budget }) => {
  const customers = await tools.call("list_customers", { status: input.status });
  const overdue = [];
  for (const c of customers.structuredContent.customers) {
    if (budget.remaining().toolCalls < 2) break;
    const inv = await tools.call("list_invoices", { customerId: c.id, status: "overdue" });
    if (inv.structuredContent.invoices.length) {
      overdue.push({ customer: c.name, count: inv.structuredContent.invoices.length });
    }
  }
  return overdue;
};
```

| Member                   | Behavior                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `input`                  | The request's `input`, or `undefined`.                                                   |
| `tools.call(name, args)` | Dispatches a nested call. Resolves to the tool's result (`content`, `structuredContent`, `isError`), including when `isError` is true. Rejects with an error whose `code` is `permission_denied`, `approval_required` or `protocol_error`. |
| `tools.prepare(name, args)` | Dispatches nothing. Records the exact call in the receipt's `prepared` and resolves to `{ prepared, hash }` (see Prepared calls). Rejects with `permission_denied` or `protocol_error`. |
| `budget.remaining()`     | An object with what is left in each metered dimension.                                   |

- The value the function resolves to is the output. It MUST be JSON-serializable.
- The sandbox MUST NOT give the program network access, a file system,
  environment variables, credentials, or the ability to load code from
  outside the request. Everything the program reaches, it reaches through
  `tools.call`.
- A program MAY have several calls in flight. `seq` follows dispatch order.
- The language level is at least ES2023. A server MAY accept more.

The profile fixes one untyped entry point on purpose. A client that wants
typed stubs generates them from `tools/list` (`inputSchema`, `outputSchema`)
and prepends them to the program; nothing in the protocol needs to know.

Other runtimes (WebAssembly modules, Python) can be defined as further
profiles without changing anything above. This revision defines none.

### Errors

A JSON-RPC error means nothing ran and there is no receipt.

| Code     | `data.reason`           | When                                                           |
| -------- | ----------------------- | -------------------------------------------------------------- |
| `-32021` |                         | The client did not declare the extension.                      |
| `-32602` | `unknown_runtime`       | `runtime` is not offered.                                      |
| `-32602` | `program_too_large`     | Source exceeds `maxProgramBytes`.                              |
| `-32602` | `unknown_tool`          | A granted tool does not exist or is not callable by the caller. `data.tools` lists them. |
| `-32602` | `effect_not_granted`    | A granted tool's class is absent from `grant.effects`. `data.tools` lists them with their class. |
| `-32602` | `effect_not_offered`    | `grant.effects` names a class the server does not offer.       |
| `-32602` | `unsupported_dimension` | The budget names a dimension the server does not meter, or another currency. |
| `-32602` | `duplicate_execution`   | The `executionId` is already known.                            |
| `-32602` | `unknown_execution`     | `execution/get` for an id the caller has no execution under.   |
| `-32602` | `unattended_effect`     | `execution/grant` for a grant that could apply an effect. `data.tools` or `data.effects` lists them. |
| `-32602` | `invalid_window`        | `execution/grant` with a window that is not positive whole numbers, or a `validUntil` that is not a moment. |
| `-32602` | `duplicate_standing`    | The `standingId` is known with other terms. `data.hash` is the known one. |
| `-32602` | `unknown_standing`      | No standing grant under this id for the caller.                |
| `-32602` | `standing_revoked`, `standing_expired` | The event starts nothing.                       |
| `-32602` | `window_exhausted`      | The window's runs or cost are used up. `data.dimension`, `data.retryAfterMs`. |

Once the grant check has passed, the server MUST answer with a result, not an
error, including for a program that fails to compile (`not_executed`).

## Rationale

**A method, not a tool.** Every shipping implementation exposes execution as a
tool, and a tool works with every client today. But a tool's arguments are
written by the model, and the point of a grant and a budget is that the model
does not write them. A method gives the host its own parameters. A server MAY
also expose a tool facade for clients without the extension; it then runs
under server defaults and SHOULD return the receipt as `structuredContent`.
Because the model writes a facade's requests, the facade MUST NOT take a grant
from them. The reference facade (`run_program`, `get_execution`,
`commit_prepared`) lets a program call read tools and only prepare the rest, so
every write is a separate, annotated tool call the host can ask about.

**No search method.** An earlier sketch had `execution/search` and
`execution/describe`. They were removed. Discovery has an owner (the
Progressive Disclosure Working Group has an open groups proposal and a written
critique of search-plus-execute meta-tools), and an execution contract that
depends on one discovery design would have to change when that design does.

**The grant names tools instead of patterns.** Naming makes the grant
checkable before execution, keeps it readable by a person approving it, and
means a server adding a tool never widens an existing program's reach.

**Budget exhaustion is uncatchable.** If a program could catch it, the handler
would run on a budget that is already spent. This is the lesson of gas in
smart-contract runtimes, which solved the same problem: untrusted code, a
caller-set ceiling, and a receipt that reports consumption whether or not the
code finished.

**`applied` is three-valued.** Issue #3394 documents what happens when a
mutating call's response is lost: the caller cannot tell whether to retry. A
program multiplies that. Forcing a yes/no would make servers guess, and a
receipt that guesses is worse than none.

**Client-chosen `executionId`.** A server-chosen id is lost with the response
it was sent in, which is the case `execution/get` exists for.

**Not built on Tasks.** The Tasks extension applies to `tools/call` only. This
revision keeps executions bounded by `wallTimeMs` and synchronous. See Open
Questions.

### Prior art

| Work                                                        | Relation                                                                                   |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Client best practices, "Programmatic Tool Calling"          | Host-side pattern. Its sandbox rules (no network, no credentials, limits) are adopted here as server requirements, and its rule that approving a script is not blanket approval of its calls is why approval is per tool, in the grant, with a call cap. |
| Cloudflare `codeMcpServer` / `openApiMcpServer`             | Server-side execution as tools. No client-visible limits, no trace, no usage.              |
| Cloudflare codemode runtime API                             | Call log with applied/pending/reverted states, approval pauses, replay. Closest design; not an MCP contract. |
| FastMCP CodeMode                                            | Server-side execution as tools; `max_tool_calls`, memory and time caps, not reported.      |
| SEP-1928 (closed, dormant)                                  | Proposed standard `searchTools` / `runSandbox` tools. No grant, budget or receipt.         |
| ext-skills#64                                               | A server-side `execute_script` tool was considered and not adopted for Skills.             |
| Discussion #2736                                            | Per-call limits and a typed `budget_exceeded` failure for sampling. Same shape, one call.  |
| agents-ig PR #31 (AMEP)                                     | Signed per-call effect receipts and dispositions. This draft reuses the disposition terms. |
| experimental-ext-tool-annotations (`action-metadata`, PR #11) | Per-tool effect and cost metadata. Would be the source of effect classes and prices.     |
| SEP-2624 Interceptors                                       | Cross-cutting validation and audit around calls. Nested calls SHOULD pass through them.    |
| core-primitives-wg, tool result shape                       | Names programmatic callers as a first-class consumer. Decides what `tools.call` resolves to. |
| Issue #3394                                                 | Lost responses on mutating calls. `executionId` plus `execution/get` is this draft's answer at program level. |

## Backward Compatibility

The extension adds two methods and changes nothing existing. A server without
it answers `-32601`. A client without it sees no difference. Tools remain
callable with `tools/call`.

## Security Implications

**The server runs code it did not write.** The sandbox requirements above are
the minimum. A server SHOULD treat every program as hostile: bound memory and
compute even when the client did not ask, and isolate executions of different
callers from each other.

**Secrets.** The objection raised against server-side scripts (typescript-sdk
#3168) is exposure of server-held secrets to client code. The program never
holds a credential: it calls tools, and the server calls the tools' backends
as it does for `tools/call`. A server MUST NOT place credentials in anything a
program can read, including tool results and error messages.

**Unreviewed data flow.** Inside a program, one tool's output becomes another
tool's input without a model or a person reading it. Text returned by a `read`
tool can therefore steer a `write` call. The controls are the grant (a
read-only grant cannot be steered into writing) and `maxCalls`. A host SHOULD
NOT grant `write` or `destructive` together with tools that return content
from untrusted sources unless a person approved those tools for this program
and `maxCalls` is small.

**Human in the loop.** The base specification says there SHOULD always be a
human able to deny tool invocations. A host SHOULD show the user the grant and
budget, which are short and exact, in place of the program, which most users
cannot review. Approving a grant is not approving each call: the server still
checks every call against it.

**Gateways.** A server that fronts other servers and runs programs across them
is a confused-deputy risk. Such a server MUST evaluate each nested call with
the caller's authority for that upstream server, never its own.

**Receipts disclose.** Arguments may hold personal data; the default trace
level is `digest` for that reason. `execution/get` MUST be bound to the
caller's authorization.

**Denial of service.** Advertised ceilings are a promise of capacity. A server
SHOULD rate-limit executions per caller as it does tool calls.

**Receipts are claims.** A receipt is as trustworthy as the server that issued
it. It makes a server's account of an execution explicit and comparable; it
does not make it true.

## Reference Implementation

Two implementations, in TypeScript and in Python, checked against each other
in both directions (each one's client against the other's server; equal
`argumentsDigest` for the same arguments). The Python one is `python/`, on the
official Python SDK (`mcp` 2.3.0) as an SDK `Extension`, with each program in
a process of its own; `python/README.md` lists what writing the draft a
second time showed, which is in Open Questions 14 and 15.

`reference/` in this repository, on the official TypeScript SDK
(`@modelcontextprotocol/server` and `/client` 2.4.0), served for protocol
revision `2026-07-28` through `createMcpHandler`:

- `src/engine.ts`, `src/execution.ts`: grant check, budget, sandbox (QuickJS
  compiled to WebAssembly), receipt. No protocol in them, so a server that
  does not use the SDK can take them as they are.
- `src/server.ts`: the capability, `execution/run`, `execution/get`, and one
  way to define a tool so that `tools/call` and programs run the same handler
  under the class its annotations state.
- `src/isolated.ts`: the same executor with each program on its own thread,
  ended from outside when the interpreter does not give control back.
- `src/prepared.ts`: `execution/commit`, over any executor: the stored
  receipt, the caller's own tool, one call per prepared call.
- `src/standing.ts`: `execution/grant`, `execution/wake`, `execution/revoke`,
  `execution/pending`, over any executor: the terms and their hash, one run
  per event, the window.
- `src/client.ts`: the calls a host makes.
- `test/`: 67 tests (10 for standing grants, 8 for prepared calls, 7 for the soft run and the
  commit of a list, 6 for a commit in one transaction, 4 for the tool facade
  with a client that declares nothing), 55 of them also on threads, the engine's 24 run both in-process and on threads, one
  per rule a reader is likely to doubt (a budget cannot
  be caught, cost is never overshot, a call in flight at the limit is
  `unknown`, an execution never runs twice).

It meters `wallTimeMs`, `toolCalls`, `outputBytes`, `memoryBytes` and `cost`,
and `computeUnits` where the server's settings name the dimension. Its unit
is `quickjs-interrupt`: one poll of QuickJS's interrupt counter, which the
interpreter counts down on calls and backward jumps. Measured: a loop of a
million additions is 201 units on every run, in process and on a thread,
on the release and the debug build of the interpreter; a program that
never ends stops at exactly its limit; sold units stop exactly at the cost
limit. Ten tests (`reference/test/steps.test.ts`). It is coarse, about five
thousand jumps to a unit, and it does not see work inside a built-in call.

Two things the implementation taught that the text now reflects:

- **A runtime's own memory limit is not a budget.** QuickJS reports its limit
  as an exception the program can catch and loop on. The budget has to be
  enforced from outside the program, with the runtime's limit set above it.
- **A limit enforced inside the interpreter is not a hard limit.** QuickJS
  asks whether to stop once per several thousand jumps. A loop of 400 native
  string searches ran for 6.2 s under a 300 ms wall-time budget and returned
  normally. A server needs a second enforcer outside the interpreter, a
  program that returns after its deadline has to be treated as out of time,
  and a receipt written by the outside enforcer describes the last state it
  observed.
- **An extension method cannot pause for input today.** The SDK accepts
  `input_required` from `tools/call`, `prompts/get` and `resources/read` only,
  which is why approval travels in the grant.

Deployed on INITE Atlas (`https://inite.ai/api/mcp/atlas`) since 2026-12-02,
on a server that does not use the SDK: `read` only, five tools, 20 calls and
10 s a program. `reference/examples/atlas-live.ts` runs one task there both
ways with no model in the loop. One run of three repetitions on 2026-12-02,
11 reads:

|         | round trips | chars into context | wall time, median |
| ------- | ----------- | ------------------ | ----------------- |
| direct  | 11          | 10,054             | 31.0 s            |
| program | 1           | 1,851              | 1.5 s             |

The program spent 0.2 to 1.0 s inside the server; 37,046 bytes of tool
results never left it. The direct figure is this client making one HTTP
request per call from one address and includes whatever the door does to
pace a caller; it is not a measure of the tools.

A second server runs it on its development host since 2026-12-02: Evoru
(`evoru.ai`, commercial property listings with a computed verdict), on SDK
1.32.1 and revision `2025-11-25`, with signed-in callers and roles, an audit
row per call, priced tools, and confirmations bound to one request. Programs
get its read tools only; each nested call passes the caller's rights, the
cost guard and the audit row as a direct call does. `examples/evoru-live.ts`,
same shape of task (a list of 10 lots, then each lot's card), three
repetitions:

|         | round trips | chars into context | wall time, median |
| ------- | ----------- | ------------------ | ----------------- |
| direct  | 11          | 34,424             | 5.2 s             |
| program | 1           | 2,645              | 1.7 s             |

186,011 bytes of tool results stayed on the server; the receipt reports
11 calls and a cost of 0 USD. What this server showed about the text is in
Open Questions 1, 12 and 13 and in the note on earlier revisions under
Capability negotiation.

Both tables count what crosses the wire with no model in the loop. Whether a
model writes such programs correctly is the Evaluation below.

## Evaluation

Maintainers have asked that proposals in this area come with evals, measured
against tool search and not only against loading every definition. `bench/`
holds the harness, the tasks, and every episode of the run below.

Twelve tasks over six read-only tools placed among forty unrelated ones, three
repetitions, four arms: every definition in context (`direct`); Anthropic's
tool search, then direct calls (`search`); one tool that runs a program
through the reference executor (`program`); search, direct calls and the
program tool together (`hybrid`). Mean per task, Claude Opus 5.5:

| Arm     | Correct | Model round trips | Tokens processed | Cost, USD | Model time, s |
| ------- | ------: | ----------------: | ---------------: | --------: | ------------: |
| direct  |   35/36 |               3.9 |           58,014 |    0.0893 |          16.6 |
| search  |   34/36 |               3.8 |           27,808 |    0.0789 |          18.1 |
| program |   36/36 |               2.0 |            8,869 |    0.0157 |           4.1 |
| hybrid  |   36/36 |               2.3 |            8,343 |    0.0207 |           6.6 |

On the eight tasks that need between 5 and 125 calls, a program cost about a
sixth of the search arm and took about a fifth of the model time. On the three
single lookups it was no better. In the hybrid arm the model ran a program in
27 of 36 episodes and never for a lookup. Claude Haiku 5.5 gave the same
ordering.

What this does not show: tools answered locally, so no tool latency is in the
numbers; prompt caching was on in every arm, which favors the direct arms;
every tool was read-only, so the grant and the effects part of the receipt
were not exercised; twelve tasks and two models from one vendor is a small
sample, and the difference in accuracy is not significant at this size.
`bench/README.md` lists the rest.

## Open Questions

1. **Pausing for approval.** (Prepared calls, above, are this draft's answer
   for now; the question of pausing stays.) Asking the user in the middle of an execution
   needs `input_required` on an extension method, which SEP-2322 does not
   provide for and the TypeScript SDK refuses. Until it is allowed, approval
   is given up front in the grant. Pausing also needs a rule against
   dispatching a call twice on resume (a journal of call results, or a
   suspended sandbox).
   A grant-level `approved` is also not enough for every server. One that
   binds a confirmation to a single prepared request (a nonce shown to the
   user with the action's summary and consumed with it) cannot accept a flag
   that covers a tool for a whole program, and has to keep such tools out of
   programs until pausing exists.
2. **Durable executions.** Should a long execution be a task? That needs Tasks
   to cover methods other than `tools/call`, or the tool facade.
3. **Method names.** `execution/run` and `execution/get` are unprefixed, as in
   official extensions. Should an unofficial extension prefix its methods?
4. **Error codes.** Everything here is `-32602` with `data.reason`. Dedicated
   codes may be warranted.
5. **`tools.call` result shape.** Tied to the Core Primitives WG's typed tool
   results. Resolving to `structuredContent` directly would make programs
   shorter and may be right once return types are discoverable.
6. **Should `isError` reject?** The profile mirrors `tools/call` and resolves.
7. **Effect vocabulary.** Three classes from core annotations, or the richer
   `action-metadata` vocabulary once it settles.
8. **Reverting.** Cloudflare's runtime has `revert` functions and rollback.
   Left out: most tools have no inverse, and a partial rollback needs its own
   receipt.
9. **Discovery inside a program.** Cloudflare's `search` runs code over an API
   description. Should a profile offer `tools.list()`? Left out to stay clear
   of discovery.
10. **Host-side receipts.** The receipt does not depend on where code runs.
    Should a host-side broker emit the same shape, and does that belong in a
    separate document?
11. **Routing headers.** Whether `execution/get` should set `Mcp-Name` to the
    `executionId`, as Tasks does for `taskId`.
12. **A price that depends on the arguments.** A tool's maximum price is one
    figure here. Where the price is a function of the arguments, the server
    has to price the call before dispatch, which the sandbox's side of the
    reference cannot do without a round trip to the host.
13. **Money a tool spends that is not its price.** A read may buy something
    upstream under the server's own limits (a listing fetched from its
    source). The `cost` dimension does not see it. A server MUST keep such a
    call out of programs or count it; should the text say so?
14. **What the byte counts measure.** `outputBytes` and `resultBytes` are
   sizes of JSON text, and two languages write the same value differently
   (`1.0` and `1`). The Python implementation writes numbers as ECMAScript
   does to agree with the TypeScript one. The text should name the
   serialization, or say the counts are the server's own and not comparable
   across servers.
15. **The language level.** "At least ES2023" excludes a server whose
   language has only an older embeddable interpreter: the QuickJS with a
   maintained Python binding is ES2021. A server could advertise its level
   beside `runtimes`, or the floor could be lower.
16. **Which group.** The Progressive Disclosure WG's charter names code mode;
    receipts and budgets are being discussed in the Agents IG and the
    Financial Services IG. No single group owns both halves.
17. **Standing grants and the Events extension.** `execution/wake` is this
    draft's answer to what an event may start. Whether that belongs here, in
    the Events extension's client guidance (its open question 1), or with
    SEP-2495 (event-driven tool invocation, which this draft has not been
    read against) is open. Standing grants are in
    the TypeScript implementation only.
18. **An exact count.** `quickjs-interrupt` counts jumps and calls, not
    work. The exact form counts every instruction of the interpreter
    itself, which needs an interpreter built to count (WebAssembly fuel, or
    a counter compiled into the bytecode loop). Whether the unit should be
    one the standard names, so that receipts from two servers can be
    compared, or stays the server's own, is open; so is who publishes the
    interpreter build a unit refers to.
19. **Checking a count needs the results.** Units depend on what the tools
    answered. A receipt carries the size of each result and not the
    result, so a caller cannot run the program again from the receipt
    alone. A digest of each result in the trace would let a caller who
    kept the results show they are the ones the count rests on.
