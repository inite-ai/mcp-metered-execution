@frostyhand, yes to 9a–9c and both lookup scope checks. I ran your [9b and control bundles](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7757877942) through our [verifier](https://github.com/inite-ai/mcp-metered-execution/blob/d672cc74034dcefc3e31a2a771fb74d5c0063bdf/verify/paid-call.mjs) using the supplied DID document. Both transfers checked out on sepolia.base.org and base-sepolia-rpc.publicnode.com.

| Evidence | Base Sepolia USDC | Signed outcome | Answer check |
| --- | ---: | --- | --- |
| 9b | 0.01 | `executed` | matches |
| 9c, same receipt with the result removed | same transfer | `executed` | skipped |
| Repriced control | 0.02 | `not_executed` · `operation_key_used` | no result or digest, as required |

The useful assertion is across receipts. Both verify individually. The same payer, resource and `operationKey` appear with two different `termsHash` values, nonces and confirmed transfers. Comparing 9b with 9c must count one transfer. Comparing 9b with the control must flag two.

Our [current wording](https://github.com/inite-ai/mcp-metered-execution/blob/d672cc74034dcefc3e31a2a771fb74d5c0063bdf/seps/0000-paid-calls.md#L639-L641) covers signing again under the same key. I'd extend the payer rule across rails and restarts.

> While a purchase is unresolved, the payer MUST NOT authorize another payment to recover it, under the original key or a fresh key. A revised offer does not constitute approval for a new purchase.

Could we add **9d**? Drop the reply, restart the host, then present a new signed price. Count calls to the signer as well as transfers. Recovery must add zero signatures, zero transfers and zero executions. As a positive control, a separately approved purchase of the same tool and arguments gets a fresh key.

@VoiceScapee, I'd put the verification source on the verifier's report. The same receipt can be checked offline today and against a node tomorrow. For an x402 cross-check, here's our [pinned v1 Base bundle](https://github.com/inite-ai/mcp-metered-execution/blob/d672cc74034dcefc3e31a2a771fb74d5c0063bdf/verify/fixtures/base-mainnet-call.json). Can your verifier distinguish “chain unchecked” from “transfer confirmed” without changing the receipt? Coverage over a time window belongs with the aggregate report.

Drafted with AI assistance (Codex).
