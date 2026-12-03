# SEP-0000: Paid Calls Extension

| Field       | Value                                                              |
| ----------- | ------------------------------------------------------------------ |
| SEP         | 0000 (unassigned; the number is the PR number)                     |
| Title       | Paid Calls Extension                                               |
| Status      | Pre-draft. Not submitted. No sponsor.                              |
| Type        | Extensions Track                                                   |
| Created     | 2026-12-03                                                         |
| Author(s)   | Mikhail Savchenko (mikefluff.com), INITE                           |
| Sponsor     | None yet                                                           |
| Extension   | `ai.inite/paid-calls` (unofficial, vendor-prefixed)                |
| Revision    | 0.1.0, written against protocol revision `2026-07-28`              |
| Related     | SEP-2007 (dormant), `ai.inite/metered-execution`                   |

> **Disclosure.** This draft was prepared with AI assistance. It describes a
> contract; the implementation it is being tried on is named under Reference
> Implementation, with what is and is not built.

## Abstract

This extension lets an MCP server charge for a tool call, and lets a client
decide in advance how much a call may cost. It defines four things: how a
tool states its price; how a client authorizes a spend, per request, with a
ceiling the server cannot exceed; what a server answers when the call is not
paid for; and the statement of what was charged, carried on the result.

It does not define a payment rail. How value moves (a prepaid balance, x402,
a card on file, an invoice) is a **method**, named in the capability and
described in its own profile. This revision defines one method, `prepaid`,
and says how x402 fits as another.

## Motivation

Servers charge for tool calls today, each in its own way. SEP-2007 proposed a
standard and went dormant on 2026-06-24 for want of a sponsor. Its review left
a clear record of what a second attempt has to get right:

- **Authorization, not proof.** SEP-2007 had the client pay and present proof.
  Reviewers pointed out that x402, its only rail, works the other way: the
  client authorizes, the server settles. A prepaid balance and a card on file
  work that way too. Proof of a completed payment is the unusual case.
- **Terms per tool, and the challenge is the truth.** Prices in `tools/list`
  go stale; the refusal must carry the terms that apply now.
- **Order of operations.** Operators of paid servers asked for the hold to
  come before the upstream call, for the charge and its record to be one
  write, and for a retried call never to be charged twice.
- **More than one rail.** Stripe-based and x402-based operators both wrote in
  the thread. A design tied to either loses the other.

There is a second reason, from the other side of the table. An agent that
can spend needs a limit it did not write itself. In every design in that
thread the limit lives in the wallet or the facilitator, outside the
protocol, so a host that talks to ten paid servers has ten places to set it
and no common way to read back what was spent. Putting the ceiling on the
request, and the charge on the result, makes spend something a host can
enforce and total without knowing the rail.

## Specification

Key words are used as in BCP 14.

### Capability negotiation

A server declares the extension in `capabilities.extensions`:

```json
"ai.inite/paid-calls": {
  "units": ["USD", "ai.inite/credit"],
  "methods": ["prepaid", "x402"]
}
```

| Field     | Meaning                                                                                   |
| --------- | ----------------------------------------------------------------------------------------- |
| `units`   | Units the server prices in: ISO 4217 codes, or a unit of its own under a reverse-DNS name. |
| `methods` | Payment methods the server accepts.                                                       |

A client declares it with the methods it can use:

```json
"ai.inite/paid-calls": { "methods": ["prepaid"] }
```

Toward a client that did not declare the extension, a server behaves as it
would without it: nothing below is sent, and a call that is not paid for is
refused in whatever way the server used before.

### Amounts

An amount is `{ "amount": "<decimal string>", "unit": "<unit>" }`. Decimal
strings, never numbers: `"0.004"`. A unit that is not a currency (a credit)
is a unit like any other; this extension does not convert between units.

### Prices

A priced tool carries its price in the tool definition's `_meta`:

```json
{
  "name": "enrich_company",
  "_meta": {
    "ai.inite/paid-calls": {
      "price": { "amount": "0.02", "unit": "USD" },
      "basis": "max"
    }
  }
}
```

| `basis`   | Meaning                                                                    |
| --------- | -------------------------------------------------------------------------- |
| `fixed`   | Every chargeable call costs exactly `price`.                               |
| `max`     | A call costs at most `price`; the actual charge depends on the arguments or the result. |

A tool with no such entry is free. A price in `tools/list` is information for
planning. The terms that bind are the ones in force when the call is made; if
they differ, the refusal says so (see Refusal).

### Authorizing a spend

A client authorizes a spend on the request, in `params._meta`:

```json
"_meta": {
  "ai.inite/paid-calls": {
    "max": { "amount": "0.02", "unit": "USD" },
    "idempotencyKey": "6f1c0a2e-…",
    "method": "prepaid"
  }
}
```

| Field            | Required | Meaning                                                                 |
| ---------------- | -------- | ----------------------------------------------------------------------- |
| `max`            | yes      | The most the caller agrees to be charged for this request.              |
| `idempotencyKey` | yes      | Chosen by the client, unique per intended call. A UUID is RECOMMENDED.  |
| `method`         | no       | One of the methods both sides declared. Default: the first in common.   |
| `payload`        | no       | Whatever the method's profile needs (an x402 payment payload, for one). |

Rules:

- A server MUST NOT charge more than `max` for the request, whatever the
  tool's price has become.
- A server MUST NOT charge a priced call that carries no authorization. It
  refuses it (see Refusal). The host writes the authorization; a model's
  arguments never carry it.
- A request repeated with the same `idempotencyKey` by the same caller MUST
  NOT be charged again. The server answers with the same charge statement,
  marked `replayed`.
- A server MUST settle the caller's ability to pay before it does work it
  would charge for: check and reserve first, then run the tool.
- A request that ends in a JSON-RPC error MUST NOT be charged. Whether a
  result with `isError: true` is charged is the server's stated policy
  (`chargesErrors` in the price entry, default `false`).

### Refusal

A priced call the server will not run for want of payment is answered with a
JSON-RPC error, code `-32402`:

```json
{
  "code": -32402,
  "message": "Payment required",
  "data": {
    "reason": "insufficient_funds",
    "price": { "amount": "0.02", "unit": "USD" },
    "basis": "fixed",
    "accepts": [
      { "method": "prepaid", "balance": { "amount": "0.005", "unit": "USD" }, "topUpUrl": "https://…" }
    ]
  }
}
```

| `reason`             | When                                                                  |
| -------------------- | --------------------------------------------------------------------- |
| `payment_required`   | The request carried no authorization.                                 |
| `over_max`           | The price exceeds the request's `max`.                                |
| `insufficient_funds` | The method cannot cover the price.                                    |
| `needs_approval`     | The payer's own limits require a person's approval. `approveUrl` MAY be given. |
| `unsupported_method` | No method in common, or `method` is not accepted.                     |
| `unit_mismatch`      | `max` is in a unit the tool is not priced in.                         |

`price` and `basis` are the terms in force. `accepts` lists what the server
will take, one entry per method, each with what that method's profile says a
payer needs. A URL in a refusal is for a person; a host MUST NOT open it
without one.

An error and not a tool result, because the one who can act on it is the
host: it holds the limits and the means of payment, and it retries with an
authorization. The model is told what the host decides to tell it.

### The charge statement

A result of a priced call carries, in the result's `_meta`:

```json
"_meta": {
  "ai.inite/paid-calls": {
    "charged": { "amount": "0.02", "unit": "USD" },
    "chargeId": "ch_01J…",
    "method": "prepaid",
    "replayed": false
  }
}
```

`charged` MAY be zero. `chargeId` identifies the charge in the server's own
records, for a dispute or a reconciliation. A server MUST send the statement
on every result of a call that carried an authorization, including one that
cost nothing.

The statement is the server's. Signing it is out of scope; a method's profile
MAY add a settlement reference the payer can verify on its own rail.

### Method profile: `prepaid`

The caller, identified by the request's authorization (an OAuth token on
HTTP), holds a balance with the server or with a billing service the server
uses. The authorization needs no `payload`. The server debits the balance
for the charge. A refusal's `accepts` entry MAY carry `balance` and
`topUpUrl`.

### Method profile: `x402` (informative in this revision)

`accepts[].requirements` carries the x402 payment requirements; the
authorization's `payload` carries the x402 payment payload; the charge
statement adds `settlement` with the network and the transaction reference.
`max` bounds the amount the payload authorizes. The server verifies before
it runs the tool and settles after, as the x402 flow has it. Normative text
waits for an implementation tried against a second party.

### With metered execution

A program run under `ai.inite/metered-execution` makes many calls for one
request. The two extensions meet in three places and need nothing more:

- `budget.cost` in `execution/run` is the authorization for every nested
  call. Nested calls carry none of their own.
- `executionId` is the idempotency key.
- The receipt's `usage.cost` and each call's `cost` are the charge
  statements. A server that implements both MUST charge what the receipt
  states and nothing else.

### Errors

| Code     | `data.reason`     | When                                                        |
| -------- | ----------------- | ----------------------------------------------------------- |
| `-32402` | see Refusal       | The call was not run for want of payment.                   |
| `-32602` | `invalid_payment` | The authorization is malformed (a number where a decimal string belongs, an empty key). |

## Rationale

- **Why `_meta` and not new fields.** A tool definition, a request and a
  result each have a place for extension data. Using it keeps the core
  schema untouched and lets a client that does not know the extension ignore
  it safely, which SEP-2007's top-level `payment` field could not.
- **Why the ceiling is on the request.** A limit kept only in a wallet is a
  limit per rail. A limit on the request is one a host enforces the same way
  for every server and every rail, and the server is bound by it too.
- **Why an error for the refusal.** See Refusal. The cost is a client that
  declares the extension and then does not handle `-32402`; that client has
  a bug it asked for.
- **Why no proof-of-payment flow.** Every rail in the SEP-2007 thread
  authorizes first and settles after. Proof of a payment already made can be
  a method's `payload` without shaping the framework around it.
- **Why units and not only currencies.** Credits are how most servers that
  charge today keep accounts. Leaving them out would leave those servers out.

## Backward Compatibility

None broken. A server sends nothing of the extension to a client that did not
declare it. A client that declared it and meets a server that did not, sees
ordinary tools.

## Security Implications

- **A model must not be able to spend.** The authorization is in `_meta`,
  written by the host. A host MUST NOT copy an amount or a key from model
  output into it.
- **A price is a claim until charged.** A client budgets on `max`, never on
  the listed price.
- **Replay.** The idempotency key is scoped to the caller. A server MUST NOT
  let one caller's key reveal or reuse another's charge.
- **URLs in refusals** come from the server and are shown to a person as
  such. They are not instructions to the model.
- **A charge statement is not a receipt of value.** It says what the server
  recorded. Disputes are settled on the rail.

## Reference Implementation

Being tried on the MCP gateway of INITE Billing (`inite-ai/inite-billing-service`,
open source), which sells access to an operator's MCP server for credits.

- Built, behind a switch that is off by default: the capability, the price in
  `tools/list`, the authorization with `max` and `idempotencyKey`, the
  `-32402` refusal with a top-up URL, the charge statement, the `prepaid`
  method.
- Not built: reserving before the upstream call. The gateway checks the
  balance first and charges after the upstream answers, so concurrent calls
  can leave one unpaid. Changing that touches the ledger and is proposed
  separately.
- Not built: a price per tool (the gateway prices a whole server), `x402` as
  a method of this extension (the service has x402 for checkout, not for
  tool calls).

The cost budget and per-call cost of `ai.inite/metered-execution` are
implemented in both of its reference implementations and run on two servers;
neither server charges through this extension yet.

## Open Questions

1. **Error or multi round-trip.** `-32402` echoes HTTP 402 and SEP-2007; the
   core has not reserved it. A comment on SEP-2007 (2026-11-20) proposes
   carrying the payment request through a multi round-trip request
   (SEP-2322) instead, which needs no new code and leaves each rail's objects
   unchanged. That fits `tools/call`. It does not replace the ceiling sent
   with the first request, which saves the round trip when the host already
   knows the price, and it does not reach a method outside the three the
   mechanism is defined for, such as `execution/run`. Both may be right: the
   ceiling up front, the round trip when it is missing or too low.
2. **Refusal as error or as result.** INITE's gateway has answered with a
   tool result since it shipped, on the argument that a model can read it and tell
   its user. This draft moves it to an error for clients that declared the
   extension. Evidence from other operators is wanted.
3. **Holds.** "Reserve first" is a MUST here and the hardest thing to build
   on a ledger that only debits. Whether it should be a SHOULD with the
   failure mode named is open.
4. **Prices that depend on arguments.** `basis: "max"` is the smallest thing
   that works. A quote step (`price/quote` with the arguments) may be needed.
5. **Who pays.** A person, an organization, an agent with its own wallet:
   the draft says "the caller" and leaves identity to authorization.
6. **Which group.** SEP-2007 had none. The Financial Services IG cannot
   sponsor and its charter excludes pricing discussions. A working group for
   payments does not exist.
