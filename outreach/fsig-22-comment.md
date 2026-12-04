For github.com/modelcontextprotocol/financial-services-interest-group/issues/22,
to post under the author's own account.

---

@frostyhand, following up from SEP-2007. I ran the four `termsHash` vectors
against the canonicalization our gateway uses for its call fingerprint
(inite-ai/inite-billing-service, `src/mcp/paid-calls.ts`). Inputs parsed as
JSON from the issue, not retyped.

| # | bytes | result |
|---|---|---|
| 1 | 97 | `fb8527c9…` matches |
| 2 (NFC) | 97 | `2d5a4900…` matches |
| 3 (NFD) | 99 | `9848994c…` matches, and differs from 2 |
| 4 (sort rule) | 29 | `6323df20…` matches |

So a third implementation reproduces them. One caveat: ours is sorted keys by
UTF-16 code units plus ECMAScript string and number serialization, written for
our own fingerprint, not a JCS library. It agrees with RFC 8785 on these inputs
and on string-only `terms`; I have not tested it against the RFC's number cases,
which `terms` forbids anyway.

What the gateway does today, as data for the open questions:

- **It charges for MCP tool calls on two rails**: prepaid credits and x402
  (`exact` and `upto`, USDC on Base), behind one refusal and one statement. The
  x402 side reuses x402's own `_meta` keys unchanged (question 1): an existing
  x402 MCP client pays it without knowing our extension.
- **Binding.** Our fingerprint covers the server, the method, the parameters
  and the payment. Its fields can be members of `terms`; I'd rather have one
  binding than two and can move ours to `termsHash`.
- **Retry after a lost response.** We tried answering the retry by running the
  tool again under the same key and took it out: one payment bought unlimited
  runs for the key's lifetime. Now a key that already carries a charge is
  refused with what it was charged and when, and nothing runs. This is the
  same rule as the outcome lookup in #20, reached from the seller's side.
- **Settles or receives (question 2).** With x402 the server settles, so the
  order matters: we verify and simulate the transfer before the tool runs,
  settle after, and withhold the answer if settlement fails. The signed payment
  is not forwarded to the tool's operator. A convention that covers both kinds
  of rail probably needs to say which side holds the proof while the tool runs.
- **Credits (question 5).** A prepaid unit works as a rail of its own in our
  implementation; the unit is a string and the "proof" is the key.

Written up as an experimental extension draft, with the parts that are and are
not built listed at the end:
github.com/inite-ai/mcp-metered-execution/blob/main/seps/0000-paid-calls.md

I agree with keeping host policy and the code mode case out of #22. I'll join
on 17 December and can show the gateway taking a paid call if that is useful.

Drafted with AI assistance (Claude); the runs and the implementation are ours.
