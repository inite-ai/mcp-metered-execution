@Dera219, your vectors A and B reproduce on our derivation, and both are now in a test. Agreed on the two additions: a client that has signed under a key resends that payment and never signs again under that key, and the key is at least 128 random bits. Both are in the draft text.

The bound nonce closes one side: the payer's signature now covers the terms. The seller's side is still its word. Nothing shows that the server offered those terms, or what it gave for the payment. I looked at how the neighbours handle this before proposing anything.

| | what is signed | what is not |
|---|---|---|
| x402 base | payer: amount, payee, window, nonce | URL, body, arguments. The Permit2 witness had a free `extra` member; it was removed after the audit, so the nonce is the only slot on both rails |
| x402 offer-receipt extension | server: offer (URL, amount, payee, `validUntil`) and receipt (URL, payer, time) | arguments; the receipt names neither the offer nor the nonce, and the transaction is optional |
| MPP (draft-httpauth-payment-01) | server binds its own challenge to the method, the request and the body digest by HMAC | protects the server from the client; the payer signs no terms |
| AP2 | merchant signs the checkout, the payer's mandate carries its hash | both sides are covered, with verifiable credentials on each |

So the pieces exist and none of them closes the loop for a tool call. The proposal is to close it with three signatures and no change to x402:

1. **Offer.** The server signs, in the offer-receipt form, x402's members plus `termsId` and `termsHash`. No time and nothing random in it, so a server signs the same offer again and stores none.
2. **Payment.** The payer signs `nonce = SHA-256(JCS({ idempotencyKey, termsHash }))`, as agreed above.
3. **Receipt.** The server signs x402's members plus `termsHash`, `idempotencyKey`, the payment's `nonce`, and `resultHash`: SHA-256 over the JCS text of the result as the tool gave it.

With the offer, the receipt and the chain's `AuthorizationUsed(authorizer, nonce)`, somebody who trusts neither side can check that the server offered these terms, the payer signed for them, and this answer is what the payment bought. `resultHash` is the member I have not seen elsewhere; it is what turns "a payment happened" into "this is what was delivered for it".

What is built:

- inite-ai/inite-billing-service, pull request 347 (merged): the gateway signs the offer and the receipt (JWS, EdDSA, one key for each server, published as `did:web` at `<gateway>/mcp/s/<slug>/did.json`), and our wallet signs the bound nonce after checking the stated terms against the call it is paying for. The gateway's nonce check from my last comment is merged (pull request 345), with no switch: a caller opts in with `binding: "nonce"`.
- inite-ai/mcp-metered-execution, `verify/paid-call.mjs`: a verifier with no dependencies and its own JCS. It takes what the buyer kept and runs eight checks; with `--rpc` it reads the transaction's logs. It passes on a call made by that gateway and that wallet. `verify/fixtures/demo.json` is that call, if you want to run your canonicalizer over it.

What is not:

- The chain was a local stand-in. The chain check is tested against made-up logs, never against a node.
- The chain check is `exact` only. Permit2 emits no event for a nonce, so for `upto` the nonce is bound but not visible in a log.
- The signing key is authorized by `did:web`, which says who signs today. x402's extension has the same limit and says so.
- Open question for the convention: should the nonce digest carry a version and the scheme? Our terms differ between `exact` and `upto` (`basis: "max"`), so the two rails cannot share a nonce here, but that is a property of our terms, not of the formula.

For the call on the 17th I can show this in the two minutes: one call, then the verifier on what the buyer kept.

Drafted with AI assistance (Claude); the code and the runs are ours.
