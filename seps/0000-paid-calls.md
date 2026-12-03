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
| Related     | SEP-2007 (dormant), x402 v2 MCP transport, `ai.inite/metered-execution` |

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
described in its own profile. This revision defines two: `prepaid`, and
`x402`, which keeps x402's own MCP transport as it is and adds the ceiling,
the binding of a payment to one call, and the order of verifying, running
and settling.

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
  "methods": ["prepaid", "x402"],
  "keyLifetime": 86400
}
```

| Field     | Meaning                                                                                   |
| --------- | ----------------------------------------------------------------------------------------- |
| `units`   | Units the server prices in: ISO 4217 codes, or a unit of its own under a reverse-DNS name. |
| `methods` | Payment methods the server accepts.                                                       |
| `keyLifetime` | Optional. Seconds for which a charged `idempotencyKey` answers for its call (see Authorization). |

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
| `payload`        | no       | Whatever the method's profile needs. `x402` needs none: its payment travels in x402's own entry. |

Rules:

- A server MUST NOT charge more than `max` for the request, whatever the
  tool's price has become.
- A server MUST NOT charge a priced call that carries no authorization. It
  refuses it (see Refusal). The host writes the authorization; a model's
  arguments never carry it.
- A request repeated with the same `idempotencyKey` by the same caller MUST
  NOT be charged again. The server answers with the same charge statement,
  marked `replayed`.
- A key stands for one call, with every method. A server MUST refuse, with
  `invalid_payment` and before it does any work, a key that returns with
  another tool or other arguments: otherwise one charge buys every later
  call sent under its key. A server MAY stop honouring a key after a time it
  states as `keyLifetime`; after that it MUST refuse the key, and MUST NOT
  run the call again uncharged.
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

### Method profile: `x402`

x402 (protocol version 2, x402 Foundation) already says how a payment rides
an MCP tool call: `specs/transports-v2/mcp.md` in its repository. This
profile changes none of it and adds what it leaves to each implementer.

**What x402's transport defines, used as it is:**

| Step             | Carrier                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------- |
| Payment required | A tool result with `isError: true`; the `PaymentRequired` object in `structuredContent` and, as JSON text, in `content[0].text`. |
| Payment          | `params._meta["x402/payment"]`: the `PaymentPayload`.                                     |
| Settlement       | `result._meta["x402/payment-response"]`: the `SettlementResponse`.                        |

A server that offers `x402` answers an unpaid call in that form, so that a
client written for x402 alone still works. The `-32402` refusal of this
extension is for methods that have no carrier of their own (see Open
Question 1).

**What this profile adds.** The request carries both entries: x402's payment,
and this extension's authorization with `method: "x402"`, `max` and
`idempotencyKey`. `max.unit` is the asset as a CAIP-19 identifier, and
`max.amount` is in the asset's smallest unit, as x402 writes amounts.

1. **The ceiling binds both sides.** A client MUST NOT sign a payment whose
   amount (scheme `exact`) or maximum (scheme `upto`) exceeds `max`. A server
   MUST refuse a payment above `max` even if the signature is valid.
2. **`basis` chooses the scheme.** `fixed` is paid with `exact`. `max` needs a
   scheme that settles less than was authorized: `upto`. A server that
   offers only `exact` prices its tools `fixed`.
3. **One key, not two.** `idempotencyKey` is the `id` of x402's
   `payment-identifier` extension, and so 16 to 128 characters long here.
4. **The payment is bound to the call.** x402's signatures do not cover what
   is being bought: an EIP-3009 authorization signs payer, payee, amount,
   validity and a random nonce, and `payment-identifier` only advises servers
   to bind the id to the request. Here it is a rule. The **call fingerprint**
   is the SHA-256 of the RFC 8785 serialization of:

   ```json
   { "server": "<the MCP endpoint URL>", "tool": "<name>",
     "arguments": "sha256:<digest of the arguments, RFC 8785>",
     "payTo": "<address>", "asset": "<CAIP-19>", "max": "<amount>",
     "idempotencyKey": "<key>" }
   ```

   A server MUST compute it for every paid call and MUST refuse, with
   `invalid_payment`, a key it has seen with another fingerprint. A server
   MUST NOT settle a payment for any call but the one whose fingerprint it
   was presented with.
5. **Verify, run, settle.** The server verifies the payment (signature,
   unused, funded) before it runs the tool and settles after. A call that
   ends in a JSON-RPC error MUST NOT be settled, then or later. Whether a
   result with `isError: true` is settled follows `chargesErrors`.
6. **An authorization that was not used is still out there.** Until its
   `validBefore`, a signed authorization the server did not settle can be
   settled by whoever holds it. A payer MUST count it against its limits
   until it expires or is seen used. A server SHOULD ask for the shortest
   validity that covers the call (`maxTimeoutSeconds`).
7. **The statement names the settlement.** `charged` is the amount settled.
   `settlement` repeats `transaction`, `network` and `payer` from the
   `SettlementResponse`. If the server answered before the transaction was
   confirmed, `settlement.status` is `confirming`.

**A stronger binding, proposed and not required.** For `exact` on EIP-3009
the nonce is the payer's to choose. If it is the call fingerprint, the chain
itself refuses a second settlement of the same call, and anyone holding the
request can check that a transfer paid for it. No x402 scheme derives the
nonce today; this would have to be agreed there, not here.

**What a payer checks before it signs** (the host or the wallet acting for
it, never the model): the terms are a scheme, network and asset it supports;
the amount is within `max`, within its limit per payment and within what is
left of its limits per day and per month, counting unexpired authorizations;
and the payee is one it allows. An allow-list of origins is not enough: the
origin says who asked and `payTo` says who is paid, so the list SHOULD hold
both.

### Agents that pay, agents that are paid

Nothing on the wire differs when the payer is an agent with a wallet of its
own. It is a host that holds a key, and rules 1 to 7 and the payer's checks
apply to it unchanged. Two neighbouring efforts answer the questions this
extension does not:

- **Who allowed the agent to spend.** AP2 (v0.2) defines Checkout and Payment
  Mandates: credentials that prove an agent may make a purchase, each in an
  open form (constraints) and a closed form (bound to one action). A mandate
  is evidence for an authorization, not a replacement for it. Where it would
  travel is not defined here (Open Question 7).
- **Payment between agents over A2A.** The `a2a-x402` extension (v0.2)
  carries the same x402 objects in A2A message metadata
  (`x402.payment.required`, `x402.payment.payload`, `x402.payment.receipts`).
  An agent reached over MCP and one reached over A2A can be paid with the
  same signed authorization; the fingerprint's `server` and `tool` become
  the agent's URL and the task.

When the payee is an agent, the payer needs one more fact: that `payTo` is
that agent's. An agent identified by a DID SHOULD list its payment addresses
in its DID document, in the document itself or through a service entry that
resolves to them, and a payer SHOULD refuse a `payTo` that is not there. A
list reached through a service entry MUST name the DID it is for, so that an
endpoint cannot vouch for another agent. Without that, anyone who can answer
for the agent's URL can name any address.

### With metered execution

A program run under `ai.inite/metered-execution` makes many calls for one
request, and nobody who can sign is in the loop while it runs. The two
extensions meet in three places:

- `budget.cost` in `execution/run` is the authorization for every nested
  call. Nested calls carry none of their own.
- `executionId` is the idempotency key.
- The receipt's `usage.cost` and each call's `cost` are the charge
  statements. A server that implements both MUST charge what the receipt
  states and nothing else.

How that is paid depends on the method:

| Method            | How a program is paid for                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `prepaid`         | Nested calls draw on the balance, never past `budget.cost`.                               |
| `x402`, `upto`    | One payment with the request: maximum `budget.cost`. The fingerprint's `tool` is `execution/run` and its `arguments` digest covers the program digest, the grant and the budget, so the payment is for this program with these permissions. The server settles once, after the execution ends, for `usage.cost`. An execution whose disposition is `not_executed` is not settled. |
| `x402`, `exact`   | Not directly: the total is not known when the payment is signed. The payer buys balance with an `exact` payment first and the program runs as `prepaid`. |

The receipt is what makes one settlement for many calls acceptable: it lists
every call the amount is made of. A payer that disputes the amount has the
program digest, the calls and their prices from the server's own statement.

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

Being tried on INITE Billing (`inite-ai/inite-billing-service`, open source).
What exists there, and how far it is from the text above:

| Part                         | State                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| Capability, price in `tools/list`, `max`, `idempotencyKey`, `-32402`, charge statement, `prepaid` | Built on the MCP gateway behind a switch that is off by default, with tests. |
| Reserve before the call      | Built, behind a second switch: credits are held behind the balance's lock before the upstream is called, given back if it fails, and a sweep returns holds whose process died. Tested with twenty concurrent calls on a balance for two. |
| Price per tool               | Built: a price per named tool, the server's price for the rest.                             |
| x402 as a payee              | Built for checkout (402 terms in protocol versions 1 and 2, scheme `exact`, USDC on Base, its own relayer, one settlement per `(payer, nonce)`), and offered from a refused tool call as a way to buy balance. For one tool call: built, in review, behind a third switch. The payment is verified and claimed, the operator's server is called, and only then is it settled; a failed call sends nothing to the chain, and an answer whose settlement failed is withheld. These payments go to an address of their own, because the invoice rail matches a transfer into a receiving wallet to an open invoice by its amount. |
| x402 as a payer              | Built: a wallet that pays an x402 seller for an agent, with limits per payment, per day and per month, an allow-list, and agents with wallets and keys of their own. |
| Rules 3 and 4 (key, binding) | On the payer's side, built: with a key the wallet's nonce is a digest of the request and the terms, so a repeat signs the same nonce and is counted once. On the payee's side, built, in review: the fingerprint is stored with the claim, a key that returns with another call or another payment is refused, and a repeat of the same call is answered again only until its payment's validity ends. |
| Rule 6 (outstanding authorizations) | Built in the wallet: an authorization the seller did not use counts against the limits until it expires. |
| Allow-list by `payTo`        | Built: a list of payees beside the list of origins, enforced by the signing key's own policy as well. |
| `basis: max`                 | Built, in review: a server's prices can be ceilings, and the operator's server states in its result what a call used. That is charged, from a hold of the ceiling when reserving is on. What the operator's server says can lower a charge and never raise it. |
| Scheme `upto`                | Built on both sides, in review, each behind its own switch. Payee: a call priced `max` is paid with a Permit2 authorization for the ceiling and settled for what it used; a call that used nothing sends no transaction. Payer: an INITE wallet signs the ceiling to a seller that names who settles, and counts the whole ceiling against its limits. A payer with no Permit2 approval and no gas signs the approval too (x402's `eip2612GasSponsoring`), for exactly the ceiling, and the payee's relayer carries it in the settlement transaction. Verified with real signatures against a faked chain, and the payer's output against the payee's own checks; not yet against Base. Not built: one payment for a whole program (the gateway does not run programs). |
| A key stands for one call    | Built, in review: with `prepaid` the gateway records a digest of the call with the charge and refuses the key for another call, or after `keyLifetime` (a day). With `x402` the fingerprint already did this. Found by building: without it a key charged once for the cheapest tool let every later call through uncharged. |
| An agent as payee            | Built, in review: an agent publishes its wallet's address under its DID, by its own choice; its DID document points to the list; a payer that names the agent it means to pay is refused unless the address in the terms is on it. An unreadable DID is a refusal, not a yes. |

Two things the implementation needed that the text above does not say. A tool
priced in one unit and paid in another (credits, and USDC through x402) has
one `price` in `tools/list`; the gateway states the price in the payer's unit
only in the refusal. And for a repeated call the gateway keeps no stored
answer: it calls the tool again without charging, which is why a repeat is
honoured only for a stated time (`keyLifetime` with `prepaid`, the payment's
validity with `x402`).

The cost budget and per-call cost of `ai.inite/metered-execution` are
implemented in both of its reference implementations and run on two servers;
neither server charges through this extension yet.

Rules 4, 5 and 6 and the payer's checks are written from that code: three of
them are what it does, and three are what it was found not to do.

## Open Questions

1. **Three carriers for a refusal.** x402's MCP transport and INITE's
   gateway answer with a tool result (`isError: true`); SEP-2007 used an
   error, `-32402`, which the core has not reserved; a comment on SEP-2007
   proposes a multi round-trip request. This draft now has two of them (a
   result for `x402`, an error for `prepaid`), which is one too many. A comment on SEP-2007 (2026-11-20) proposes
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
6. **Binding in the signature.** The fingerprint as the EIP-3009 nonce is a
   change to how x402 payers choose nonces. It belongs in an x402 extension
   or scheme, and is raised there or not at all.
7. **Mandates.** Whether an AP2 mandate travels with the authorization, and
   what a server does with one it cannot verify.
8. **Many small calls outside a program.** x402 specifies a
   `batch-settlement` scheme. Its fit with a charge statement per call was
   not examined.
9. **Which group.** SEP-2007 had none. The Financial Services IG cannot
   sponsor and its charter excludes pricing discussions. A working group for
   payments does not exist.
