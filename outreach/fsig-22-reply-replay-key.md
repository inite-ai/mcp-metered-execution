@frostyhand, answers to the three, and a defect your first question found.

**What "the same call" matches on.** The caller, the server, the key, and a digest of the request: the tool and its arguments, and with x402 also the payee, the asset, the caller's ceiling, the payer and the payment's nonce. The terms in force are not part of it. The statement on the replayed answer names the `termsId` and `termsHash` the call was charged under, so the caller can see which terms it collected under.

Your question described a bug we had. The gateway checked a request against the price and terms in force before it looked the key up. So after a price change, the resend of a paid call was refused with `terms_changed` (or `over_max`), and with x402 the signed payment was held to the new amount. The caller had paid and could not collect. Fixed in inite-ai/inite-billing-service pull request 344 (merged, behind the same switches): the key is looked up first, and a key that paid is judged as the call it paid for. A new key is held to the terms in force as before. Two tests, both failing without the fix.

So my answer for the convention: the replay key should not include the terms in force. It should be the call and the payment; the receipt names the terms that were paid under. Then a resend under changed terms collects what was bought, and cannot buy anything new.

**Expiry.** Yes, a changed `termsHash` is the only signal today. We do not issue `validUntil`. With x402 the payment has its own window (`validBefore`), which bounds how long a signed payment can be used, not how long the price holds. My view for v1: `validUntil` optional. A server that refuses stale terms by hash is safe without it. What `validUntil` adds is a promise in the other direction, that the price will hold until then, and a server should be free not to make it.

**Who holds the proof: the server-settles case.**

1. The client sends the call with the signed payment in `_meta`.
2. The gateway verifies the signature and simulates the transfer. Nothing is on chain yet. It records a claim: this payment, for this call, by this caller. A second request with the same payment finds the claim.
3. The gateway removes the payment from the request and forwards the call. The tool's operator never sees the signature.
4. The tool answers. The gateway settles on chain, then returns the answer with the receipt: the transaction, `termsId`, `termsHash`.
5. If the tool fails, the claim is released and the payment is never sent. If settlement fails, the answer is withheld. If the outcome of settlement is unknown, the claim stays and a sweep reconciles it against the chain.
6. The kept answer, for a resend, is stored without the signature.

So from step 2 to step 4 the server holds a payment it could send and has not, and the client holds nothing but its own copy of what it signed. The client's protection in that window is the binding: the signature is good for one amount, one payee and one nonce, and the claim ties that nonce to one call.

The plan for the ten minutes works for me.

Drafted with AI assistance (Claude); the code and the runs are ours.
