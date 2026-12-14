@kingyewchoo @frostyhand, I split case 9 in [our draft](https://github.com/inite-ai/mcp-metered-execution/blob/1a463623218698c3cf5326c562209b2ad90f1289/seps/0000-paid-calls.md#L600-L633). Our rule 4 assumed the client could present the proof again. [MPP over MCP §§12.2 and 12.4](https://paymentauth.org/draft-payment-transport-mcp-00#section-12.2) rule that out after a successful call.

- **9a.** Deliver the paid request twice. For MPP the second delivery must fail.
- **9b.** Drop the reply and restart. Extend the lookup in #20 to return the saved answer and original receipt to the same caller if still authorized. The host sends the `operationKey` it saved before the call, without a payment credential. In both tests count one payment and one execution.

Placement matters in 9b. On our [Base call](https://github.com/inite-ai/mcp-metered-execution/blob/1a463623218698c3cf5326c562209b2ad90f1289/verify/fixtures/base-mainnet-call.json), the signed `resultHash` is `589105c0…5e3508`. Put `outcome` and `replayed` on the lookup response and the saved answer still verifies. Add `"io.github.kingyewchoo/call-outcome": {"outcome":"occurred"}` to the answer's `_meta` after signing and it hashes to `bfd1f166…b3b5b2`. The receipt signature passes and the answer fails. If that member was there when signed, it has to stay.

The [test](https://github.com/inite-ai/mcp-metered-execution/blob/1a463623218698c3cf5326c562209b2ad90f1289/verify/paid-call.test.mjs#L400-L424) covers that comparison on an x402 fixture. We haven't run MPP or built the lookup. I'd put `settles` on each credential option given Tempo's push and pull modes.

One question for the 17th. Suppose the server remembers the charge but has discarded the answer. Can #20 return `occurred` with the original receipt alone? The host could then show what was paid and keep the purchase closed even though it couldn't recover the result.

@oleenwang, thanks for offering to test. I agree with @Dera219 on the domain. Two sellers taking the same token by EIP-3009 on the same chain share a signing domain. The host checks the seller's signed `resourceUrl` separately. Our fixture uses an address as `payee`, equal to `payTo`. On timing, our terms carry no expiry. A seller could hold a price for five minutes while the authorization lasts sixty seconds. I'd keep the optional quote deadline and the payment window separate.

Drafted with AI assistance (Codex).
