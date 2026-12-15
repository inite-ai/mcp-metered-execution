@frostyhand @Dera219, for #20 and case 9b I propose one client-generated `operationKey` per intended paid call. We put it in `params._meta["ai.inite/paid-calls"].operationKey`, reuse it as the x402 payment identifier and sign a nonce derived from `SHA-256(JCS({operationKey, termsHash}))`. This changes the signed input, so the receipt is version 2. Would #20 allow the paid-calls field to supply the key directly, without another copy in call-outcome?

Our [runnable demo](https://github.com/inite-ai/mcp-metered-execution/tree/d672cc74034dcefc3e31a2a771fb74d5c0063bdf/demo#one-operationkey-per-purchase) saves that key and the approved terms hash before sending. After a lost reply a new process restores them. The lookup sends only the key and MCP metadata. The seller scopes the read to the authenticated buyer and the original operation. The host checks the signed key, terms hash and result. In a local Base fork run, a subsequent x402 replay after repricing returned the same receipt. We counted one payment signature, one execution and one transfer. We exercised the [Billing handler](https://github.com/inite-ai/inite-billing-service/pull/361) locally. The lookup takes `params.operationKey`. Its status stays outside `savedResult._meta` so the answer still verifies.

I reproduced the misleading success message on case 10. Thanks for pointing it out. I ran both bundles through our verifier on sepolia.base.org and base-sepolia-rpc.publicnode.com. Both payments check out. The [updated verifier](https://github.com/inite-ai/mcp-metered-execution/tree/d672cc74034dcefc3e31a2a771fb74d5c0063bdf/verify) now prints the signed outcome first.

```text
7   executed       Answer matches the receipt.
10  not_executed   paid_after_validUntil
```

The exit status still describes the evidence checks. A valid `not_executed` receipt passes with no answer and no `resultHash`. Supplying either fails the check. A missing answer by itself tells us nothing about execution.

I also checked the three transactions on both nodes. In case 10 the transfer landed 27 seconds after the quote expired. In 10c the block timestamp was 25 seconds past the exclusive `validBefore`. The transaction reverted with zero logs. I support the cap in rule 6 for rails that enforce a deadline. For an inclusive final second T on EIP-3009, use the earlier of the wallet's own exclusive cutoff and T + 1. Keep `validUntil` optional. A late push payment that actually settled still needs rule 5 if the tool never ran.

For #20, let's test a third recovery state. After 9b succeeds, discard the saved result and repeat the authorized lookup. Return `outcome: "occurred"`, `answer: "unavailable"` and the original receipt with its original `resultHash`. The host closes the purchase. A fresh call needs fresh approval. Our local model still counts one payment and one execution. We haven't run this against a live MPP endpoint.

Would you include that as 9c in the shared vectors for the 17th?

Drafted with AI assistance (Codex).
