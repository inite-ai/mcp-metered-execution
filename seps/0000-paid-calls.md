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
| Revision    | 0.3.0, written against protocol revision `2026-07-28`              |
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
| `units`   | Units the server prices in: an ISO 4217 code, an asset as a CAIP-19 identifier, or a unit of its own under a reverse-DNS name. |
| `methods` | Payment methods the server accepts, in the server's order of preference.                  |
| `keyLifetime` | Optional. The least time, in seconds, for which the server remembers a charged `operationKey` (see Authorizing a spend). Absent: it does not forget. |

A client declares it with the methods it can use:

```json
"ai.inite/paid-calls": { "methods": ["prepaid"] }
```

For MCP `2026-07-28`, use [per-request negotiation](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning).
A server MUST implement `server/discover`. Its result includes
`resultType: "complete"`, `supportedVersions` and `capabilities`. A client
MAY discover first. The server MUST NOT depend on that exchange or infer
payment support from connection state. Discovery and listing are free.

The client sends [MCP request metadata](https://modelcontextprotocol.io/specification/2026-07-28/basic#_meta)
on every request, including discovery, listing, authorization and retries.
Protocol version and client capabilities are required. Client information
is recommended. A host advertising a method grants no authority to spend.
For example, the host can ask for the terms of a particular tool call:

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "invoice_balance",
    "arguments": { "invoiceId": "INV-1042" },
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { "name": "INITE", "version": "0.3.0" },
      "io.modelcontextprotocol/clientCapabilities": {
        "extensions": { "ai.inite/paid-calls": { "methods": ["x402"] } }
      }
    }
  }
}
```

Examples below show extension fields only. Merge them into the same
`params._meta` object. A client MUST keep the protocol fields when adding
a payment. Missing required request metadata fails with `-32602`. For an
unsupported version use `-32022` and report `data.requested` and
`data.supported`. A missing required client capability uses `-32021`
and `data.requiredCapabilities`. These failures precede any billing and
MUST NOT trigger wallet authorization.

Toward a client that did not declare the extension, a server behaves as it
would without it: nothing below is sent, and a call that is not paid for is
refused in whatever way the server used before. That may be plain x402; this
document does not govern it.

### Amounts

An amount is `{ "amount": "<decimal string>", "unit": "<unit>" }`. Decimal
strings, never numbers: `"0.004"`. Digits with at most one decimal point; no
sign, no exponent. A unit that is not a currency (a credit) is a unit like
any other; this extension does not convert between units. Where a unit has a
smallest part and a ceiling names less than one, a server reads the ceiling
rounded down and never up.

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

`chargesErrors` (boolean, default `false`) in the same entry says whether a
result with `isError: true` is charged.

When the extension is negotiated, a tool with no such entry is free. A price in `tools/list` is information for
planning. The terms that bind are the ones in force when the call is made; if
they differ, the refusal says so (see Refusal). A tool has one listed price;
a server that also takes another unit states that price in the refusal.

Pricing for other methods requires a method-specific profile. This
revision specifies the payment challenge for `tools/call` only.

### Authorizing a spend

A client authorizes a spend on the request, in `params._meta`:

```json
"_meta": {
  "ai.inite/paid-calls": {
    "max": { "amount": "0.02", "unit": "USD" },
    "operationKey": "6f1c0a2e-…",
    "method": "prepaid"
  }
}
```

| Field            | Required | Meaning                                                                 |
| ---------------- | -------- | ----------------------------------------------------------------------- |
| `max`            | yes      | The most the caller agrees to be charged for this request.              |
| `operationKey` | yes      | Chosen by the client, unique per intended call: 1 to 128 printable ASCII characters. A UUID is RECOMMENDED. |
| `method`         | no       | One of the methods both sides declared. Default: the first of the server's `methods` that the client declared. |
| `payload`        | no       | Whatever the method's profile needs. `x402` needs none: its payment travels in x402's own entry. |

Rules:

- A server MUST NOT charge more than `max` for the request, whatever the
  tool's price has become.
- A server MUST NOT charge a priced call that carries no authorization. It
  refuses it (see Refusal). The host writes the authorization; a model's
  arguments never carry it.
- A key pays for one call, once, with every method. A server MUST NOT charge
  twice under one key of one caller.
- If a method forbids reusing a payment credential, the server MUST
  reject a spent credential without returning a saved answer. Recovery
  needs a separate lookup (see rule 4 under Rails where the client settles).
- On a permitted retry, a key that already carries a charge opens nothing.
  Before doing any work, a server MUST return either the result of the call
  the key paid for and that call's statement marked `replayed`, if it kept
  that result and the request is the same call, or `key_used` (see
  Errors). It MUST NOT run the call again for the one charge: a repeat that
  runs is the tool used a second time for nothing, as often as the caller
  cares to repeat. The same call means the same method and the same
  parameters outside `_meta`, including the tool name and arguments.
  Validate the original payment identity separately. A new JSON-RPC id,
  client version or catalogue price does not create a new purchase.
  A different tool at the same price MUST NOT receive the stored result
  or run against the original charge.
- A `key_used` answer to the same call carries what the key was charged, so a
  client that lost the first answer knows it paid once. To a different call
  it says only that the key is used.
- A server SHOULD keep the result for as long as it remembers the key. A
  caller told only that its key is used has paid and holds nothing.
  A new key would buy another execution. A measurement of
  agents paying by x402 (github.com/frostyhand/pay-twice, simulated seller
  and wallet) found that a seller's answer after a settled payment decides
  whether the agent signs a second one. A kept result is the client's
  private data: a server that keeps it SHOULD keep it protected and no
  longer than the key.
- A refusal before dispatch leaves the key unused. After dispatch, the
  absence of a charge alone says nothing about tool effects. See the
  [proposed recovery rules](#recovery-after-dispatch-proposal-for-discussion).
- Of two requests under one key that arrive together, at most one is answered
  with a result.
- A server MUST remember a charged key for at least `keyLifetime` if it
  states one, and otherwise for as long as it can be asked. A key it has
  forgotten is a new key.
- A server MUST settle the caller's ability to pay before it does work it
  would charge for: check and reserve first, then run the tool.
- A request that ends in a JSON-RPC error MUST NOT be charged. Whether a
  result with `isError: true` is charged is the server's stated policy
  (`chargesErrors` in the price entry, default `false`).

### Refusal

For a negotiated `tools/call` without authorization the server MUST
return an [MCP tool execution error](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#error-handling).
The result has `resultType: "complete"` and `isError: true`. The refusal
completes this request. The tool MUST NOT run and the refusal MUST NOT
be charged, regardless of `chargesErrors`. No payment-specific JSON-RPC
code or HTTP status is required.

This draft places the challenge under `result._meta["ai.inite/paid-calls"]`.
A host MUST match the response id, extension and reason, select a mutually
supported method and verify its terms before requesting authorization.
A text refusal or `isError` alone is insufficient. Where another method
supports a different result shape, a profile MUST specify the carrier
before paid calls can be used with that method.

**Optional diagnostics (INITE profile, proposed).** An HTTP endpoint that
can choose its error representation MAY return
[RFC 9457 Problem Details](https://www.rfc-editor.org/rfc/rfc9457.html)
as `application/problem+json`. If present, `status` matches the HTTP
response status. Preserve any required JSON-RPC envelope. A 503 during
lookup gives the host no new evidence about the original operation.
A successful lookup with `outcome: "unknown"` is a valid result.

For a fresh MCP refusal whose schema permits it, a seller MAY include
`structuredContent.problem` alongside the existing method data. This is
an application convention. RFC 9457 defines the HTTP representation.
For example, the following fragment describes a refusal over stdio,
where there is no HTTP status to report.

```json
{
  "problem": {
    "type": "https://github.com/inite-ai/mcp-metered-execution/blob/main/seps/0000-paid-calls.md#refusal",
    "title": "Payment required",
    "detail": "Review the signed offer before authorizing this call."
  }
}
```

Hosts MAY display this diagnostic. They MUST NOT derive a price, payment
authorization, retry decision or execution outcome from it or from an
HTTP status. The challenge in `_meta` and verification of the selected
terms remain mandatory for this flow. If a diagnostic belongs to a
signed result, include it before hashing. Never append it on recovery.

Example of a prepaid-only refusal:

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": {
    "resultType": "complete",
    "isError": true,
    "content": [{ "type": "text", "text": "Insufficient prepaid funds" }],
    "_meta": {
      "ai.inite/paid-calls": {
        "reason": "insufficient_funds",
        "price": { "amount": "0.02", "unit": "USD" },
        "basis": "fixed",
        "accepts": [
          { "method": "prepaid", "balance": { "amount": "0.005", "unit": "USD" } }
        ]
      }
    }
  }
}
```

| `reason`             | When                                                                  |
| -------------------- | --------------------------------------------------------------------- |
| `payment_required`   | The request carried no authorization.                                 |
| `over_max`           | The price exceeds the request's `max`.                                |
| `insufficient_funds` | The method cannot cover the price.                                    |
| `needs_approval`     | The method will not pay for this caller until a person approves it. The method's `accepts` entry MAY carry `approveUrl`. |
| `unsupported_method` | No method in common, or `method` is not accepted.                     |
| `unit_mismatch`      | `max` is in a unit the tool is not priced in.                         |
| `terms_changed`      | The request named terms by `termsHash`, and they are not the terms in force. |

`price` and `basis` are the terms in force. `accepts` lists what the server
will take, one entry per method, each with what that method's profile says a
payer needs. A URL in a refusal is for a person; a host MUST NOT open it
without one.

#### Terms with a hash

`max` says how much the payer will pay at most. It does not say for what: if
the price changes between a refusal and the retry and the ceiling still covers
it, the payer is charged a price it did not read. So a refusal SHOULD also
state the terms as objects a payer can name, in the challenge’s `terms`, one for each
entry of `accepts`:

```json
"terms": [
  {
    "method": "prepaid",
    "terms": {
      "tool": "forecast",
      "argumentsHash": "sha256:0ee04e56…",
      "amount": "2",
      "currency": "ai.inite/credit",
      "payee": "https://billing.example/mcp/s/weather",
      "termsId": "t-0aec9d53c74893b3"
    },
    "termsHashAlg": "sha-256-jcs",
    "termsHash": "a2a1bca7…"
  }
]
```

`termsHash` is SHA-256 over the UTF-8 bytes of the JCS (RFC 8785)
serialization of `terms`, in lowercase hexadecimal. Every member of `terms` is
a string. `argumentsHash` is `sha256:` and the SHA-256 of the JCS text of the
call's `arguments` (an absent `arguments` is `{}`). `terms` has `"basis":
"max"` when the amount is a ceiling. For a priced request that is not a tool
call, `tool` is the method and `argumentsHash` covers `params` without
`_meta`.

A payer MAY send `termsHash` in the authorization, beside `max`. When it
does, the server MUST run and charge the call under exactly those terms, or
refuse it with `terms_changed` and the terms in force, before any work. The
statement of a call names the terms it was charged under, as `termsId` and
`termsHash`. A payer SHOULD check stated terms before it pays: that the hash
is the terms' own, that the tool and the arguments are its call's, and that
the amount and the payee are the ones the method's own objects ask for.

In the `x402` profile's refusal, which is x402's own `PaymentRequired`, the
same entry is in `extensions["ai.inite/paid-calls"].info`.

The object, the hash and their four test vectors are those of a proposal in
the MCP Financial Services interest group (its issue 22), which is under
discussion; this section follows it and will change with it. Two differences
today: these terms carry no expiry, and the server need not keep them. They
hold no time and nothing random, so a server can state them again from the
call and its prices, and a changed price is another hash.

With `x402`, a payer MAY bind its payment to the terms. What it signs names
an amount and a payee and nothing about the tool or its arguments, so the
`termsHash` beside a payment is the server's word (raised in the same
discussion). The payment's nonce is 32 bytes the payer also signs. A payer
that sets it to SHA-256 over the JCS text of
`{ "operationKey": …, "termsHash": … }` and sends `"binding": "nonce"`
with `termsHash` in the authorization is refused (`invalid_payment`) when
the nonce is anything else, before the payment is taken. A server that
offers this lists `bindings: ["nonce"]` in its capability, and its statement
says `"binding": "nonce"` for a payment whose nonce is the bound one. The key
is in the digest so that a retry is one nonce and a second purchase of the
same thing is another. This draft uses the nonce binding discussed in #22 with
the version 2 field name proposed here. On an x402 retry a client that has
signed under a key resends that payment and never signs again under that key,
because a new price under the same key is a new nonce and both transfers
could settle. The key carries the protection against guessing the terms from
the public nonce, so it SHOULD be at least 128 random bits.

The bound nonce is the payer's signature over the terms. A server MAY sign
its own side, so that the whole purchase can be checked by somebody who
trusts neither party. The form is x402's signed offers and receipts
(`format: "jws"`), with this extension's members beside x402's own:

- **The offer**, on the `x402` terms of a refusal as `offer` and in x402's
  `extensions["offer-receipt"]`: `resourceUrl`, `scheme`, `network`, `asset`,
  `payTo`, `amount`, `termsId`, `termsHash`. It holds no time and nothing
  random, so a server signs the same offer again and remembers none.
- **The receipt**, on the statement of a paid result as `receipt` and in
  `x402/payment-response`: `resourceUrl`, `network`, `asset`, `payer`,
  `amount`, `transaction`, `issuedAt`, `termsId`, `termsHash`,
  `operationKey`, the payment's `nonce`, `bound`, and `resultHash`:
  SHA-256 over the JCS text of the result after the removal below.

On MCP `2026-07-28` a completed tool result MUST include
`resultType: "complete"`. A server MUST finalize this field and any
`_meta["io.modelcontextprotocol/serverInfo"]` before computing the digest.
A verifier hashes the actual wire result, preserving both fields when present.
It MUST NOT synthesize them in legacy evidence. An `input_required`
result is intermediate and MUST NOT be treated as a completed purchase.

The server, before it signs, and the verifier, before it checks, hash the
same thing. Each takes the result and removes two members from its `_meta`
and nothing else: `x402/payment-response`, and this
extension's statement, which is the member keyed by the extension's
identifier (`ai.inite/paid-calls` while the identifier is a vendor's). If
`_meta` is then empty, it removes `_meta` too, and that holds for a server
whose tool itself returned `_meta: {}`: a server that hashed the tool's raw
output there would sign a hash no verifier computes. Every other member of
`_meta` stays in the hash, including any supplied by another extension.
The rule names the statement by
its role, so a new identifier changes the key to remove and no hash. The
rule for an empty `_meta` is not a detail: the result of the call settled
on Base (below) hashes to `589105c0…5e3508` with `_meta` removed and to
`c01bafda…7c1015` with `_meta: {}` kept, and a second implementation found
the difference by guessing wrong first (FSIG issue 22, 2026-12-09). Both
hashes are a test of the verifier.

Unlike the terms, a result holds numbers, and that is where serializers
part. `resultHash` is over RFC 8785 text with its number rule (section
3.2.2.3, the ECMAScript one): `21.0` is written `21`, `1e-7` stays `1e-7`,
`-0.0` is `0`. A serializer that only sorts keys gives another hash for an
honest answer. A number is the IEEE 754 double it parses to, so a result
that needs an integer beyond 2^53 to survive SHOULD carry it as a string.

Three kinds of text pass an ordinary JSON parser and change on the way in,
and a hash over what the parser returned no longer names one answer. The
integer `12345678901234567890` and the integer `12345678901234567891` are
both read as `12345678901234567000`, so one receipt would cover either. A
name used twice in one object is read as its last use by some parsers and
its first by others, so an honest answer gets two hashes. A string with a
lone surrogate has no UTF-8 form and no RFC 8785 text. These are the
exclusions of I-JSON ([RFC 7493](https://www.rfc-editor.org/rfc/rfc7493.html)).
A server MUST NOT sign a `resultHash` over a result whose text has an
integer written out beyond 2^53 - 1, a repeated name or a lone surrogate,
and a verifier MUST refuse to hash one, reading the text and not the
parsed value. The reference verifier does (`strictParse`), with a test.

A tool can still return such a result, and by then it has run. The server
delivers the result and charges for the call, and its receipt carries no
`resultHash` and the member `unattested` with the reason
(`"result_not_hashable"`): the receipt proves the payment and the terms
and says that it names no answer. A verifier reports that and fails
nothing; it fails a receipt that carries both, and it fails unhashable
text under a receipt that does name an answer. Charging is the choice
made here because the work is done and the buyer has the answer, and
because a call that is free whenever the tool prints a large number is
free to whoever can lead it to print one. Built on the INITE gateway in
inite-ai/inite-billing-service pull request 378, in review.
One vector, from the review of this text (FSIG issue 22): the result
`{"content":[{"type":"text","text":"21 C, wind 4 m/s"}],"structuredContent":{"tempC":21.0,"windMs":4.0,"humidity":0.62}}`
has `resultHash`
`584a72e4f2bdf6286a57a41c4ecd88433542c429ebb03ba4d86cdc6cfdabe1f6`.

The payload of both is JCS text. The signing key is named by a DID URL
(`kid`), and a verifier MUST confirm that the DID is the one of
`resourceUrl`, as x402's extension requires. With the offer, the receipt
and the chain's record of the spent nonce (EIP-3009 emits
`AuthorizationUsed(authorizer, nonce)`; Permit2 emits nothing, and the nonce
is an argument of the call to x402's proxy, which a verifier reads from the
transaction), three things hold without trusting
anyone's log: the server offered these terms, the payer signed for them,
and this answer is what the payment bought. x402's receipt alone names the
resource and the payer; it does not name the arguments, the terms, the
nonce or the answer.

**Signed format.** Receipt version 2 uses `operationKey`. Historical
version 1 evidence below uses `idempotencyKey` in both the receipt and
the nonce input. Renaming a signed field changes the canonical bytes.
Verifiers select the format by signed version and reject mixed formats.
The old name is invalid on new authorizations.
The offer and the receipt carry versions of their own: under receipt
version 2 the offer stays version 1, and a verifier that expects one
number for both rejects an honest call.

Built on both sides (inite-ai/inite-billing-service: the gateway's nonce
check in pull request 345, the signed offer and receipt and the wallet's
bound nonce in pull request 347).
[`verify/paid-call.mjs`](../verify/paid-call.mjs) is a verifier with no
dependencies and its own JCS; it passes every check on a call made by that
gateway and that wallet, with the chain a local stand-in. Its chain check
covers EIP-3009 and both of x402's Permit2 proxies, and reads five real
settlements on Base right, one for each way of settling. One paid call of
this convention has been settled on Base (0.02 USDC, `exact`, transaction
`0xd401e7142ee747101f68265982a3040bf256dc79c25e7da768050e35ab3224b9`, from
local keys) and passes all eight checks against the chain; none by `upto`.
A second implementation, sharing no code with ours, passed its own 39
checks on that call against two Base nodes (Dera219, FSIG issue 22,
2026-12-09), among them four ours does not make: the `kid` is the RFC 7638
thumbprint of the key, the payer's signature recovers from the calldata,
the block time is inside the authorization's window, and
`x402/payment-response` names the same payer, transaction and amount as
the receipt. A Permit2 settlement inside a
batch is read from the node's call trace; no real one was found on Base to
test that on. The version of the derivation is
named in signed data (`version` in the receipt, `scheme` in the offer) and
not in the nonce: the two rails keep separate nonce ledgers, so a scheme in
the digest would stop no double payment; signing once under a key does.
Not built: receipts for calls paid from a balance.

The host interprets payment challenges, applies the buyer's limits and
decides whether to retry with an authorization.

### The charge statement

A completed execution of a priced call carries the following statement
in the result's `_meta`:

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

`replayed` is `true` only on a kept result returned again for a key that
already paid (see Authorizing a spend).

`charged` MAY be zero. `chargeId` identifies the charge in the server's own
records, for a dispute or a reconciliation. A server MUST send the statement
on every final execution result under an accepted authorization,
including one that cost nothing. An unpaid challenge carries no statement.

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

When x402 is mutually supported the initial tool refusal MUST also
carry the [x402 v2 PaymentRequired object](https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/mcp.md)
using the two representations above. Its `accepts` lists x402 payment
requirements only. The extension metadata lists all proposed methods.
The host MUST check that the selected payment requirements agree with
the signed terms before signing. An invalid x402 amount uses the same
x402 transport. A malformed authorization can still fail parameter
validation before the seller attempts any payment.

**What this profile adds.** The request carries both entries: x402's payment,
and this extension's authorization with `method: "x402"`, `max` and
`operationKey`. `max.unit` is the asset as a CAIP-19 identifier, and
`max.amount` is in the asset's smallest unit, as x402 writes amounts.

```json
"_meta": {
  "ai.inite/paid-calls": {
    "max": { "amount": "20000", "unit": "eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
    "operationKey": "call_0123456789abcdef",
    "method": "x402"
  },
  "x402/payment": { "x402Version": 2, "accepted": { "scheme": "exact", "…": "…" }, "payload": { "…": "…" },
    "extensions": { "payment-identifier": { "info": { "id": "call_0123456789abcdef" } } } }
}
```

1. **The ceiling binds both sides.** A client MUST NOT sign a payment whose
   amount (scheme `exact`) or maximum (scheme `upto`) exceeds `max`. A server
   MUST refuse a payment above `max` even if the signature is valid.
2. **`basis` chooses the scheme.** `fixed` is paid with `exact`. `max` needs a
   scheme that settles less than was authorized: `upto`. A server that
   offers only `exact` prices its tools `fixed`.
3. **One key, not two.** `operationKey` is the `id` of x402's
   `payment-identifier` extension, and so here 16 to 128 characters of
   letters, digits, hyphens and underscores. A client SHOULD send the
   extension with that `id`; a server MUST refuse a payment whose `id`
   differs from the key.
4. **The payment is bound to the call.** x402's signatures do not cover what
   is being bought: an EIP-3009 authorization signs payer, payee, amount,
   validity and a random nonce, and `payment-identifier` only advises servers
   to bind the id to the request. Here it is a rule. The **call fingerprint**
   is the SHA-256 of the RFC 8785 serialization of:

   ```json
   { "server": "<the MCP endpoint URL>", "tool": "<name>",
     "arguments": "sha256:<digest of the arguments, RFC 8785>",
     "payTo": "<address>", "asset": "<CAIP-19>", "max": "<amount>",
     "operationKey": "<key>" }
   ```

   `server` is the endpoint URL as the server advertises it, `payTo` is
   lower-case hex, and absent arguments are `{}`. The fingerprint does not
   cross the wire: a client can compute it to know what its payment will be
   held to. A server MUST compute it for every paid call and MUST refuse,
   with `invalid_payment`, a key it has seen with another fingerprint or with
   another payment. A server MUST NOT settle a payment for any call but the
   one whose fingerprint it was presented with. For a charged key, check
   the call and payment against the saved purchase before consulting today's
   prices. A change of price or payee cannot change what the caller already
   bought. Only a separately approved purchase takes a fresh key.
5. **Verify, run, settle.** The server verifies the payment (signature,
   unused, funded) before it runs the tool and settles after. It SHOULD also
   run the settlement as a simulation before the tool, and refuse a call
   whose payment could not be settled now: what only the chain knows (a
   blocked account, a paused token) is otherwise learnt after the work. A
   call that ends in a JSON-RPC error MUST NOT be settled, then or later.
   Whether a result with `isError: true` is settled follows `chargesErrors`.
   If the settlement fails after the tool ran, the server withholds the
   result and answers in x402's refusal form, as x402's transport has it.
   **A signed payment goes no further than the party that settles it.** A
   server that passes the call on (a gateway, a proxy) MUST remove
   `x402/payment` from what it forwards.
6. **An authorization that was not used is still out there.** Until its
   `validBefore`, a signed authorization the server did not settle can be
   settled by whoever holds it. A payer MUST count it against its limits
   until it expires or is seen used. A server SHOULD ask for the shortest
   validity that covers the call (`maxTimeoutSeconds`). This duration
   helps set the payment window. An optional `validUntil` would say how
   long the seller honours a price. Neither extends the other. For example,
   a five-minute quote cannot extend a sixty-second authorization.

   **Proposed deadline check** ([FSIG #22, case 10c](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7724971752)).
   If the signed terms include `validUntil` and the rail supports an
   enforceable deadline, the payer MUST cap the authorization at the earlier
   of its own deadline and the quote deadline. A server submitting the
   authorization SHOULD reject a longer window before running the tool.
   For an inclusive final UTC second T on [EIP-3009](https://eips.ethereum.org/EIPS/eip-3009),
   the token checks block time strictly below `validBefore`. Use
   `validBefore <= T + 1` in Unix seconds. A transfer mined at T can still
   settle. At T + 1 it cannot. A reverted payment alone warrants no paid
   receipt. A rail without a deadline can still transfer funds late. Rule 5
   under client settlement covers payment without execution.
   **A payment landed by somebody else (proposed).** An `exact`
   authorization is settled by whoever broadcasts it, and it passes
   through gateways and logs on its way. In
   [case 10d](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7901652491)
   the payer's own transaction reverted, the signed authorization was then
   readable in that transaction's input, and another party copied it and
   landed it inside the window. The money went to the payee the payer
   signed for, so nothing was stolen, but the server did not submit it.
   A server that finds a nonce already used, with no call of its own under
   that `operationKey`, MUST NOT answer only that the authorization is
   used. It reads the rail for that payer and nonce. If the transfer paid
   the offer's payee the signed amount, the call is paid: the server runs
   it and names that transaction in the receipt, or signs `not_executed`
   under rule 5 of the client-settles rules. A payer treats a reverted
   transaction inside the window as unknown, never as unpaid. On the INITE
   gateway this is inite-ai/inite-billing-service pull request 377, in
   review: before the work it honours only a payment bound by its nonce
   (rule 4), because every other member of a landed payment can be read
   off the chain; after the work it honours the claim it already held.
7. **The statement names the settlement.** `charged` is the amount settled.
   `settlement` repeats `transaction`, `network` and `payer` from the
   `SettlementResponse`. If the server answered before the transaction was
   confirmed, `settlement.status` is `confirming`; otherwise it is absent.

   ```json
   "ai.inite/paid-calls": {
     "charged": { "amount": "20000", "unit": "eip155:8453/erc20:0x8335…2913" },
     "chargeId": "…", "method": "x402", "replayed": false,
     "settlement": { "transaction": "0x…", "network": "eip155:8453", "payer": "0x…" }
   }
   ```

**Call fingerprint and nonce.** The seller uses the fingerprint for
replay checks. When the buyer selects `binding: "nonce"`, the wallet derives
the nonce from `operationKey` and `termsHash` as specified above. The
fingerprint itself is never substituted for this nonce.

When a signed offer is present, the host checks its `resourceUrl` against
the intended resource. The wallet checks the [EIP-712 domain](https://eips.ethereum.org/EIPS/eip-712)
against the contract on the selected chain. For [x402 exact](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_evm.md)
that contract is the token for EIP-3009 and Permit2 for a Permit2 signature.
Two servers taking the same token on the same chain by EIP-3009 share
that domain and can have different origins.

**What a payer checks before it signs** (the host or the wallet acting for
it, never the model): the terms are a scheme, network and asset it supports;
the amount is within `max`, within its limit per payment and within what is
left of its limits per day and per month, counting unexpired authorizations;
and the payee is one it allows. An allow-list of origins is not enough: the
origin says who asked and `payTo` says who is paid, so the list SHOULD hold
both. Whose limits these are depends on whose money it is: a person's, set
where the model cannot reach, for an agent spending a person's money; the
agent's own for an agent that owns its wallet. Each scheme has its own
ledger of spent nonces. A payer using the bound nonce defined above MUST
keep the original scheme with the purchase and MUST NOT sign again under
the same key, even if offered another scheme.

**Proposed payer rule across rails** ([FSIG #22, 9d](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7779713397)).
While a purchase is unresolved, the payer MUST NOT authorize another
payment to recover it, under the original key or a fresh key. A revised
offer does not constitute approval for a new purchase. Apply this check
before invoking the signer, including after a restart. A client that
settles directly may already have transferred funds by the time the
server can refuse another execution.

### Rails where the client settles (proposed, not built)

Everything above is for a rail where the client authorizes and the server
settles. On some rails the client completes the payment itself and shows
evidence of it: a Lightning invoice, an EIP-3009 authorization the wallet
submits, a plain transfer, a bank payment. Money has then moved before the
server sees anything, so a mismatch of terms costs a refund and not a
released claim. Five rules were proposed for that side in the review of
this text (frostyhand, FSIG issue 22, 2026-12-09). Rule 4 incorporates
[the proposed split of case 9](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7677431754).

1. The terms ride inside the payment where the rail has a slot: the bound
   nonce where the client signs; on Lightning the invoice's description
   hash (`h`), with the JCS text of `terms` as the description, so `h` is
   `termsHash` and the payee's signature on the invoice is the offer. A
   rail with no slot says it does not bind. Two purchases of the same
   thing then share `h`; what tells them apart is the invoice's payment
   hash, which the receipt carries where an x402 receipt carries the
   `nonce`, and the replay key on Lightning is the call and the payment
   hash. The other way, also proposed there and left to the interest
   group's call: the description is the JCS text of `{ operationKey,
   termsHash }`, so `h` is the bound nonce itself and a client checks an
   invoice as it checks an EIP-3009 authorization; the client must then
   send its key before the invoice is issued. The payment hash is in the
   receipt either way.
2. The host checks the offer's signature and what the payment will commit
   to before it pays. Compare the exact approved terms, including the amount
   and recipient, even if a revised amount fits the spending limit. Apply
   rule 6's proposed deadline check here too. In a proposed MPP profile the
   challenge MUST bind the tool name and `argumentsHash` to the purchase.
3. The server confirms the payment with the rail, not from the client's
   word, before the tool runs.
4. A proof is spent once. If the method permits resubmission, the same
   caller presenting the same call and proof gets the kept answer marked
   `replayed`, or `key_used` if the answer is gone. If the method forbids
   resubmission, reject the duplicate. Neither path runs the tool or moves
   money again. Losing the reply never authorizes a second payment.
5. A paid call that does not run gets a signed receipt that says so:
   `termsHash`, the key, the rail's reference, no `resultHash`, and the
   outcome `not_executed` (the word [metered execution](0000-metered-execution.md)
   uses for an execution that did nothing). Where the server settles, a
   call that does not run is not settled by the server. The payment can
   still land without it: see "A payment landed by somebody else" below.

#### Recovering a lost answer (proposed)

[MPP over MCP §§12.2 and 12.4](https://paymentauth.org/draft-payment-transport-mcp-00#section-12.2)
requires rejection of a credential for a used challenge and bars the
client from keeping the credential beyond immediate use. Cases 9a and 9b
exercise that constraint. Cases 9c and 9d also apply to other rails.
Count payments on the ledger and executions at the tool. Each original
purchase must have one of each through recovery.

- **9a. Duplicate delivery.** Deliver the paid request twice in the
  harness. The second delivery fails the credential check.
- **9b. Lost reply.** Drop the successful reply and start a fresh session.
  Before sending the original call, the host durably saves one
  [#20](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/20)
  `operationKey` and the approved `termsHash`. It sends only that key
  and MCP metadata to `get-outcome`. No payment credential is required.
  The server authenticates the original caller, checks current access
  and matches the saved call and payment. Possession of the key alone
  gives no access.
- **9c. Answer unavailable.** After 9b, discard the saved answer while
  retaining the receipt. Repeat the authorized lookup and check that the
  original signed receipt is byte-identical. Return `occurred` and
  `answer: "unavailable"`. The verifier skips the missing answer check.
- **9d. Reprice after restart.** Drop the first successful reply. Restart
  the client from its checkpoint and present a new signed offer for the
  same tool and arguments at a different price. Resolve the original key
  against its saved terms. Count zero additional payment signatures,
  transfers and executions. A timeout or `unknown` keeps recovery unresolved.
  As a separate positive control, explicitly approve a new purchase at the
  revised price. Expect a fresh key, one new payment and one new execution.

For the [published v2 evidence](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7757877942),
9b and 9c share a transfer. The repriced control has a second confirmed
transfer under the original scoped key and a signed `not_executed`
receipt. An auditor comparing the pair should flag the second payment
even when both receipts verify in isolation. Compare distinct transfers
within a purchase, since a receipt may appear in multiple lookup responses.

**One key per intended purchase.** The host sends
`params._meta["ai.inite/paid-calls"].operationKey` on the paid
`tools/call`. The x402 payment identifier, if present, MUST match.
The seller scopes the key to the authenticated buyer and seller.
A fresh purchase requires a new key even for identical terms.

[FSIG #20](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/20)
discusses a generic `params._meta["io.github.kingyewchoo/call-outcome"].operationKey`.
This profile already identifies the purchase in paid-calls. It does
not require a second entry. In the experimental lookup the key is the
input to `io.github.kingyewchoo/get-outcome`, so it goes in
`params.operationKey`. The host checks the signed key and terms hash
against its saved values. A JSON-RPC request ID correlates one reply.
An HTTP `Idempotency-Key` header can deduplicate an HTTP request.
Neither field is the purchase key on the MCP wire.

In 9b the proposed addition to `occurred` is the saved answer and original
signed receipt, when available. Put `replayed` on the lookup response.
Check both the dropped and recovered answers against the original
`resultHash`. Adding lookup metadata to the saved answer changes that hash.
If execution occurred but the saved result is gone, the proposed lookup
returns `outcome: "occurred"`, `answer: "unavailable"` and the original
signed receipt. Retain its original `resultHash`. The host closes the
purchase and shows that the answer is unavailable. A fresh call needs
a new quote and approval. A missing result by itself proves neither
execution nor non-execution. A signed `not_executed` receipt instead
records payment without execution and MUST omit `resultHash`.

On `unknown`, `expired` or a missing record, hold the purchase for
reconciliation. Even `none` for the tool leaves a client-submitted
transfer to check separately.

[Billing #361](https://github.com/inite-ai/inite-billing-service/pull/361)
implements a scoped lookup for a settled call with a retained answer.
It returns `unknown` when the answer cannot be recovered.
The [local demo](../demo/README.md#one-operationkey-per-purchase) calls
that handler on step 9 and compares it with x402 replay on step 13.
[Case 12](../demo/model.mjs)
models a one-use proof and subsequent loss of the saved result offline.
[Case 49](../demo/cases/repriced.mjs) exercises 9d with a simulated
server-settled payment and a separate approval after successful recovery.

#### Recovery after dispatch (proposal for discussion)

Consider a client that sends `create_invoice` once and loses the reply.
A second `tools/call` could create another invoice even if the first
payment failed. The client needs to know what happened to the call,
whether it can recover the answer and what happened to the payment.
Use the same scoped `operationKey` for all three questions.

The following rules are candidates for the paid profile of the proposed
lookup. They do not require a gateway, a particular rail or a storage
design. The field names below are for interoperability testing.

| What the server can establish | Proposed lookup result | Client action |
| --- | --- | --- |
| The effect is unresolved while the tool is still running | `outcome: "unknown"` | Wait and repeat the lookup within the client's retry budget. On timeout, reconcile. |
| The server cannot establish what happened | `outcome: "unknown"` | Reconcile. Silence, a lost connection and a missing record do not establish non-execution. |
| Execution is established but answer availability is still being determined | `outcome: "occurred"`, omit `answer` | Repeat the lookup within the retry budget. |
| Execution completed and the answer can be returned | `outcome: "occurred"`, `answer: "available"` | Verify the original receipt and result before accepting the answer. Preserve any tool error. |
| Execution completed but the answer cannot be returned | `outcome: "occurred"`, `answer: "unavailable"` | Keep the original receipt when available. A new purchase needs explicit approval. |
| A client-settled payment succeeded and the seller can attest that the tool never ran | Signed `not_executed` receipt under rule 5 | Reconcile that payment. There is no result digest. |

When `answer` is `available`, include the original tool result as
`savedResult`. Omit it otherwise. An omitted `answer` makes no claim
about availability. A server expecting progress may suggest when to
check again. A timeout on the lookup adds no evidence of execution or
non-execution. This keeps the [#20 outcome vocabulary](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/20#issuecomment-7779713990)
independent of the payment status.

**Held instructions (client test proposal).** Deliver the same verified
`occurred` reply for K three times across two client restarts. Stop the
first worker after saving the outcome and before deciding a held instruction.
Retain the evidence of intent and its source locally. A model suggestion
cannot become a user confirmation during handoff. With intent unresolved,
show exactly one held instruction and make zero signer calls. A confirmed
retry becomes a duplicate of K. A separately approved purchase may proceed
once with a fresh key if the budget still permits it after counting K.
Keep its link to K in the host's audit record. These are client decisions.
The outcome of K stays unchanged across all branches.
See [the proposed control in #20](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/20#issuecomment-7815839797).

**Shared wallet and worker handoff (client test proposal).** Two agents
may act for the same user. Treat permission to use a funding account,
authority to continue a particular instruction and permission to retrieve
its result as separate checks. A wallet address or an agent DID alone
cannot identify a purchase. No additional wire identifier is required.

Have two workers read one held instruction. Before the signer is invoked,
atomically claim that instruction, persist its fresh `operationKey` and
reserve the approved amount against the applicable shared budget. Require
one signer call. Stop the winner after signing and again in a separate run
after settlement, before saving the receipt. A replacement authorized in
the same recovery scope looks up the persisted key. Keep unresolved funds
reserved on `unknown`. Count a verified completion once. As a control,
approve two independent identical calls. With room for both, expect two
distinct keys. With room for one, leave the other instruction held.

For a sensitivity check, let both workers observe the same held approval
before either proceeds. In an isolated test host, omit only the recheck
for an existing claim at commit. Keep enough budget for two fees and
persist both keys before signing. Expect two keys and two transfers.
Restore the check and require one of each. If a stored key survives a
stale transition back to held, keep its fee counted and reconcile that
key without issuing a new authorization.

As a negative control, grant B spending access to A’s funding account
without granting B authority over A’s instruction. While pending and
again after settlement, deny B both the claim and the saved answer.
Report the enforcement layer and the number of seller lookups separately.
The [portable assertion](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/20#issuecomment-7855648662)
is that an unauthorized caller receives neither the saved result nor
its receipt. A host enforcing the decision locally should also make
zero seller lookups. This keeps the attempt and its timing private from
the seller. A seller enforcing its own buyer scope receives the lookup
and may return an indistinguishable `unknown` without disclosing data.
Test that scope with a separate buyer account. This alone cannot show
that the seller distinguishes agents within one account.

Then authorize B to continue and read in the original recovery scope.
Expect the original result with zero additional signatures or paid sends.

**When can a negative lookup establish `none`?** For a dispatched write,
an exhaustive empty search establishes absence only within its window.
The authority for the effect must also prevent a later commit for that
operation across all execution paths. The search must cover the entire
possible history through that decision, including any writes that won a
race with it. A stale snapshot remains insufficient even after closure.
If either guarantee is missing, retain `unknown` on a negative lookup.
Expiry of a client timeout or of a cached answer cannot close a write.
See [the scope discussion in #20](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/20#issuecomment-7782854753).

**Payer decision (proposal).** Every `unknown` keeps the purchase unresolved
and its approval reserved, regardless of `exhausted`. Block new payment
authorizations under both the original key and a fresh key for that
approval. A verified `occurred` establishes execution. Accept `none` as
final only with a verified receipt bound to this operation from an
authority able to establish complete coverage and enforce closure as
above. A signature over an empty search alone is insufficient.
Resolution never replenishes the original approval. Reconcile payment
status separately, including a paid `not_executed` receipt.

On a rail whose payment carries a deadline the token enforces, the payment
side of a final `none` can be checked by anyone
([three runs](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7875472643)).
The receipt names its closure point (on EIP-3009, `validBefore`), is
signed after it, and the host itself sees chain time past it with the
nonce unused. A `none` signed earlier stays `unknown`. If the rail shows
the nonce used, a final `none` does not close the purchase: the money
moved, and the proof gets a signed `not_executed`. The execution side
still rests on the server's word that nothing runs under the key.

**The approval behind each key.** Receipts cannot tell a second payment
for one approval from a second approved purchase: under a fresh key both
verify, with the same payer, resource, tool and arguments
([9d and its controls](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7793844232)).
A host MUST keep, across restarts, which approval authorized each
`operationKey`, written before the signer is called. That record is the
audit evidence, and only the payer can enforce the rule it supports.

**The charge is the payment for the saved nonce (case 9e).** An answer can
arrive without its settlement member
([observed on x402 over HTTP](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7888445591)).
The host keeps the answer, keeps the approval reserved and treats the
charge as unknown, never as unpaid. It closes the charge by asking the
rail for the payer and the nonce it saved before signing, not by looking
for a transfer of the right amount to the right payee: in the
[run](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7900250831)
a second transfer of the same amount to the same payee, under another
nonce, sat seven blocks away with the same log indices. A client that
collects observations keys them by transaction hash and log index, since
the log index alone merged the two. A purchase is resolved when both the
charge and the result are closed.

In the proposed observation, identify the authority (`source`), the range
examined (`window`), the time of the observation (`checkedAt`) and whether
the range was fully searched (`exhausted`). Keep the observation outside
`savedResult` and the original receipt. If the server supplies no coverage
data, the host can log its own request interval and mark coverage unknown.
That interval cannot establish which records the server examined.
Preserve reported coverage exactly, including partial ranges. In the
[interrupted-read control](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7859342410),
a search through position 2 misses the record at 3. Fail the test if the
host changes false to true, drops the window or expands it to include 3.
A complete search of the same prefix still cannot resolve the purchase.
Apply the same separation to [verification reports in #22](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7782828204).
A confirmed transfer alone does not establish the tool effect.

Example from the INITE prototype, shown as a fragment of a lookup result.
The server uses the authenticated buyer and seller to scope the key.

```json
{
  "outcome": "unknown",
  "observation": {
    "source": "retained-paid-calls",
    "window": { "kind": "current-record", "operationKey": "call_0123456789abcdef" },
    "checkedAt": "2026-12-16T19:30:00.000Z",
    "exhausted": true
  }
}
```

The server completed a point read of the currently recoverable record.
An empty or expired entry leaves the operation unresolved. On a storage
read failure the same lookup returns `unknown` with `exhausted: false`.
This source cannot attest to a full tool history or prevent a late commit.
A positive lookup returns the observation alongside the signed answer.


A lookup MUST NOT dispatch the tool or initiate a transfer. A host
MUST NOT turn any of these responses into an automatic new purchase. If a
write may already have taken effect, even a retry under the same key
requires a guarantee against repeating the effect or reconciliation
with the tool. One charge alone gives no such guarantee.

The server MAY include the current `settlement` on the lookup response.
Use `confirming` while awaiting a definitive decision, `confirmed` when the
original payment succeeds, and `failed` only on definitive failure.
Omission leaves payment status unspecified. Bind this observation to the
original payment reference. A client verifies the reference against its
saved evidence and the rail's confirmation policy before treating the
charge as final. A timeout is insufficient evidence of failure.

For example, these are projections of two possible **lookup** results
after the same provisional reply. The first can include the saved answer
and original receipt. The second reports execution even though payment
failed. It issues no paid receipt. Neither rewrites the provisional reply.

```json
[
  {"outcome":"occurred","answer":"available","settlement":{"status":"confirmed"}},
  {"outcome":"occurred","answer":"unavailable","settlement":{"status":"failed"}}
]
```

The query's `outcome`, `answer` and current `settlement` stay outside the
original signed result. A receipt for an earlier provisional reply cannot
prove final payment. A tool can also return `isError: true` after applying
some effects. Preserve its original content and apply the advertised
`chargesErrors` policy. The application decides how to resume partial work.

The [ten proposed cases](../verify/fixtures/paid-recovery.json) give each
party's expected behavior. Their `lookup` objects contain only the fields
under comparison. They omit the RPC envelope, references, signatures and
result bodies. Test each case with one approved purchase. Compare the
reply fields, original signed bytes, tool effects and confirmed transfers
independently. Include a fresh session and a new RPC id for the lookup.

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
| `-32602` | `invalid_payment` | The authorization is malformed (a number where a decimal string belongs, an empty key), or, with `x402`, its key was seen with another call or another payment. |
| `-32602` | `key_used`        | The key already carries a charge. `data.sameCall` says whether it was for this call. If so, `data.charged` and `data.chargedAt` say what and when. A client MUST NOT automatically retry with a fresh key. |

## Rationale

- **Why `_meta` and not new fields.** A tool definition, a request and a
  result each have a place for extension data. Using it keeps the core
  schema untouched and lets a client that does not know the extension ignore
  it safely, which SEP-2007's top-level `payment` field could not.
- **Why the ceiling is on the request.** A limit kept only in a wallet is a
  limit per rail. A limit on the request is one a host enforces the same way
  for every server and every rail, and the server is bound by it too.
- **Why a tool result.** Payment is a business condition. The client can
  read the challenge in an ordinary MCP tool result. A malformed
  authorization remains an invalid parameter.
- **Why no proof-of-payment flow.** Every rail in the SEP-2007 thread
  authorizes first and settles after. Proof of a payment already made can be
  a method's `payload` without shaping the framework around it. The review
  since asked for that side to be written down; see "Rails where the client
  settles". It stays a profile of a method and changes nothing above.
- **Why units and not only currencies.** Credits are how most servers that
  charge today keep accounts. Leaving them out would leave those servers out.

## Backward Compatibility

On `2025-11-25` and earlier, a legacy implementation negotiates at
`initialize`. A modern client MUST NOT silently retry an authorized call
on a legacy path. When the extension is unavailable, ordinary tools may
still spend prepaid credits under the seller's policy.

Revision 0.1 used `-32402`. Legacy hosts may still receive that code.
For a `2026-07-28` tool call using this extension the seller returns the
tool result defined in Refusal and MUST preserve the original signed terms.

## Security Implications

- **A model must not be able to spend.** The authorization is in `_meta`,
  written by the host. A host MUST NOT copy an amount or a key from model
  output into it.
- **A price is a claim until charged.** A client budgets on `max`, never on
  the listed price.
- **Replay.** The idempotency key is scoped to the caller. A server MUST NOT
  let one caller's key reveal or reuse another's charge.
- **A repeat that runs is free use.** A server that answers a charged key by
  running the tool again sells every later identical call for nothing: a day
  of polling a live source for one price, and every side effect repeated.
  Hence the rule: the kept result, or a refusal.
- **A signed payment is a bearer instrument.** Whoever reads an `exact`
  payment can put it on chain; whoever is named in an `upto` one can. It
  travels in `_meta`, through every gateway and into every log on the way. It
  is stripped before forwarding (rule 5), kept out of logs, and signed for
  the shortest validity that covers the call.
- **Work is done before it is paid for.** With verify, run, settle, a payer
  can move the money while the tool runs. The result is withheld, the work
  and its side effects are not undone. Simulation before the call narrows
  this and does not close it. A server for which that matters takes payment
  first (`prepaid`).
- **Under `upto` the seller says what was used.** The payer's protection is
  the ceiling and the statement, not a proof. A payer that needs more needs a
  receipt it can check, which is what metered execution's receipt is for.
- **Unused authorizations are a way to exhaust a payer.** Rule 6 makes a
  payer count what it signed until it expires. A seller that collects
  signatures and settles none uses up the payer's limits for that long. Short
  validity bounds it; an allow-list of payees keeps strangers from trying.
- **A DID document is fetched from the payee's side of the network.** A
  `did:web` identifier rests on the same DNS and TLS as the agent's own URL,
  so the check adds nothing against whoever controls that origin; it helps
  when the payment terms come from somewhere else. The payer fetches URLs
  another party chose: public addresses only, a few of them, under one
  deadline.
- **`confirming` is not `paid`.** A statement sent before the transaction is
  confirmed can be followed by a revert, and this draft has no message that
  says so later. A payer that needs finality reads the chain.
- **Payments on a public chain link calls to a wallet**, and a refusal that
  carries `balance` tells whoever holds the caller's token what it holds.
- **A wallet offered to a model as a tool** is a payer like any other: its
  limits are a person's, enforced outside the model. What the model passes
  (a maximum, a key) can narrow a payment and never widen it.
- **URLs in refusals** come from the server and are shown to a person as
  such. They are not instructions to the model.
- **A charge statement is not a receipt of value.** It says what the server
  recorded. Disputes are settled on the rail.

## Reference Implementation

The [local paid-call harness](../demo/README.md) runs revision 0.2
over MCP `2026-07-28`. The Billing gateway returns the x402 PaymentRequired
tool result directly. The local transport passes the reply through unchanged.
The SDK supplies
the tool result before Billing signs. The historical Base fixture retains
its original wire format.

Being tried on INITE Billing (`inite-ai/inite-billing-service`, open source).
What exists there, and how far it is from the text above:

| Part                         | State                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| Capability, price in `tools/list`, `max`, `operationKey`, charge statement, `prepaid` | Implemented behind a feature flag. The gateway advertises the extension in `server/discover` and in legacy `initialize`. For modern tool calls it returns a completed tool error with the refusal in metadata. When both parties support x402 the body carries PaymentRequired. Legacy hosts retain `-32402`. The gateway does not implement `needs_approval`. |
| Intermediate results | A response with `resultType: "input_required"` does not consume the prepaid hold or settle an x402 payment. |
| Reserve before the call      | Built, behind a second switch: credits are held behind the balance's lock before the upstream is called, given back if it fails, and a sweep returns holds whose process died. Tested with twenty concurrent calls on a balance for two. |
| Price per tool               | Built: a price per named tool, the server's price for the rest. Requests that are not tool calls are charged the server's price and have no listing. |
| x402 as a payee              | Built for checkout (402 terms in protocol versions 1 and 2, scheme `exact`, USDC on Base, its own relayer, one settlement per `(payer, nonce)`), and offered from a refused tool call as a way to buy balance. For one tool call: built, behind a third switch. The payment is verified and claimed, the operator's server is called, and only then is it settled; a failed call sends nothing to the chain, and an answer whose settlement failed is withheld. These payments go to an address of their own, because the invoice rail matches a transfer into a receiving wallet to an open invoice by its amount. |
| x402 as a payer              | Built: a wallet that pays an x402 seller over HTTP for an agent, with limits per payment, per day and per month and an allow-list for an agent spending a person's money, and agents with wallets and keys of their own, which set their own limits. For an MCP tool call the wallet signs and the agent sends: it takes the terms the call was refused with, in either form, holds them to the same limits and returns the `_meta` entries to attach. The wallet and the gateway are tested end to end against each other, for `exact` and `upto`. |
| Rules 3 and 4 (key, binding) | On the payer's side, built: with a key the wallet's nonce is a digest of the request (for a tool call: the server, the tool and the arguments), the terms and the scheme, so a repeat signs the same nonce and is counted once; for a tool call it sends the key as `payment-identifier`. On the payee's side, built: the fingerprint is stored with the claim, and a key that returns with another call or another payment is refused. |
| Rule 6 (outstanding authorizations) | Built in the wallet: an authorization the seller did not use counts against the limits until it expires. |
| Allow-list by `payTo`        | Built: a list of payees beside the list of origins, enforced by the signing key's own policy as well. |
| Terms with a hash           | Built on the gateway and in the wallet: stated in both refusal forms, checked when a caller names them, named on the statement; the wallet checks them before it signs and returns the hash. The four vectors of the interest group's proposal are a test. Without expiry, and stateless. Merged in pull request 334 there, with the switches off; pull request 335 adds a script that pays one real call on a running gateway, which has not been run against a deployed one. |
| `basis: max`                 | Built: a server's prices can be ceilings, and the operator's server states in its result what a call used. That is charged, from a hold of the ceiling when reserving is on. What the operator's server says can lower a charge and never raise it. |
| Scheme `upto`                | Built on both sides, each behind its own switch. Payee: a call priced `max` is paid with a Permit2 authorization for the ceiling and settled for what it used; a call that used nothing sends no transaction. Payer: an INITE wallet signs the ceiling to a seller that names who settles, and counts the whole ceiling against its limits. A payer with no Permit2 approval and no gas signs the approval too (x402's `eip2612GasSponsoring`), for exactly the ceiling, and the payee's relayer carries it in the settlement transaction. What the wallet signs and what the relayer sends were run by `eth_call` against the Permit2, proxy and USDC contracts on Base: both settlement calls execute, and a settlement by another address, above the ceiling, to another payee or for zero is refused by the contracts. No transaction has been sent. The signing policies that hold the keys to this have not been run at the key custodian. Not built: one payment for a whole program (the gateway does not run programs). |
| A key pays for one call, once | Built: the gateway records a digest of the request with the charge, and a key that carries a charge is refused before any work with `key_used`, with what it was charged when the call is the same. Kept results are built (pull request 337 there, merged, the switch off by default): with a switch the gateway keeps the answer sealed for the key's lifetime and gives it again, `replayed`, to the same caller for the same call, and with x402 for the same payment; without it the gateway keeps no results. Found by building, twice: first that a key charged once for the cheapest tool let every later call through uncharged, then that honouring a repeat by running the tool again sold the same call for nothing for as long as the key lived. |
| An agent as payee            | Built: an agent publishes its wallet's address under its DID, by its own choice; its DID document points to the list; a payer that names the agent it means to pay is refused unless the address in the terms is on it. An unreadable DID is a refusal, not a yes. The payer checks only when it is told which agent it means to pay. |
| Rule 5 (verify, run, settle) | Built: signature, unused nonce, funds and a simulation of the settlement before the call; fees and the relayer's budget for the day checked before the call; the payment removed from what is forwarded; a settlement left unfinished brought to what the chain says by a sweep. |

The last round of this (a key that pays once, the payment kept from the
operator, event streams, simulation, separate signing policies, the wallet
signing for a tool call) came from a review of the first: pull requests 331,
332 and 333 there.

One thing the implementation needed that the text did not say until it was
built: a tool priced in one unit and paid in another (credits, and USDC
through x402) has one `price` in `tools/list`, and the gateway states the
price in the payer's unit only in the refusal. The text above now says so.

The cost budget and per-call cost of `ai.inite/metered-execution` are
implemented in both of its reference implementations and run on two servers;
neither server charges through this extension yet.

Rules 4, 5 and 6, the rule that a key pays once and the payer's checks are
written from that code, and several of them from what it was found not to
do: the Security Implications list is in large part a list of what a review
of it turned up.

## Open Questions

1. **Multi round-trip requests.** Which payments require additional user
   input via MCP elicitation? A wallet capability alone grants no authority
   to spend. The current x402 flow uses its defined tool result.
2. **Other MCP methods.** Which result shape carries a payment challenge
   for a resource read or program execution? Those methods have no
   `CallToolResult` and need their own profile.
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
9. **Which side settles, said in the terms.** Put `"settles": "server"`
   or `"client"` on each offered credential option? One method can allow
   both. For a non-zero [Tempo charge](https://paymentauth.org/draft-tempo-charge-00#section-4.5)
   the server broadcasts a signed transaction in pull mode and the client
   broadcasts in push mode. The host needs to know which before it pays.
   This field remains a proposal.
10. **A deadline and a slow payment.** With the proposed EIP-3009 cap
   in rule 6, block time decides. For rails without an enforceable payment
   deadline, should the server use the rail's time or when it saw the
   payment? This draft favours the rail's time and requires the seller
   to honour or refund a timely payment.
11. **Which group.** SEP-2007 had none. The Financial Services IG cannot
   sponsor and its charter excludes pricing discussions. A working group for
   payments does not exist.
12. **A result that comes later.** A call answered with a task, as MCP
   2026-07-28 allows, returns a handle first and the answer afterwards.
   Which of the two does `resultHash` cover, when is the call charged,
   and what does a cancellation in between cost? Nothing here says, and
   nothing is built.
13. **A transfer that leaves the chain.** A receipt names a transaction
   that a reorganization later drops. With the deadline cap of rule 6 the
   authorization may have expired by then and cannot be landed again. Who
   bears that, and how many confirmations a receipt should wait for, is
   not decided. `confirming` covers only the time before the first
   confirmation.
14. **A receipt read years later.** `did:web` says who signs today. After
   a key is rotated or a domain lapses, an old receipt verifies only
   against a DID document the buyer kept. Should the receipt carry the
   key, or the seller publish its past keys with dates?
15. **Hashes of small answers.** `resultHash` over "yes" or "no", or
   `argumentsHash` over one city name, is found by trying the candidates,
   and receipts are shown to auditors. Does a receipt need a salt kept
   with the answer?
16. **A refund has no binding.** A paid `not_executed` receipt leaves the
   seller owing money, and nothing ties a refund transfer to the
   operation it repays, so two refunds or none look alike on the rail.
17. **A paid server behind a paid server.** A gateway that resells a paid
   tool replaces the upstream's statement with its own, and the removal
   rule for `resultHash` drops the member either way. The upstream's
   receipt does not reach the buyer.
