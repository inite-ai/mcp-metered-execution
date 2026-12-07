@Dera219, agreed on the gap: on x402 the payer signs the amount and the payee, and nothing about the tool or its arguments, so a `termsHash` next to the proof is the server's word. Putting the terms into the nonce fixes that without touching x402.

One data point and one change I would make.

**Data point: we already derive the nonce, on the paying side.** The wallet in the same repository (inite-ai/inite-billing-service, `src/wallet/payment-binding.ts`) does not pick the nonce at random when the caller sends an idempotency key. It is SHA-256 over the request, the payee, the amount and the key. We did it for retries: the same request under the same key signs the same nonce again, and USDC settles a nonce once, so a resend cannot pay twice even if the seller forgot the first payment. It has run on EIP-3009 (`exact`) and on a Permit2 nonce (`upto`); the two need different digests, because the same 32 bytes could otherwise settle once on each ledger. What it lacks is what you propose: it is our private derivation, so nobody else can check it.

**The change: take uniqueness from the idempotency key, not from `termsId`.** Your point 1 is right that `nonce = termsHash` gives two identical calls one nonce. I would not fix it with a random `termsId`, for three reasons.

- A server can then state terms without remembering them. Ours does: `termsId` is derived, and the server recomputes the terms from the request and the price. A random `termsId` per offer has to be stored, or echoed back by the client and believed, and an echoed random value is a client-held salt under another name.
- The convention already has that salt. With `nonce = SHA-256(JCS({ "termsHash": …, "idempotencyKey": … }))`, the same purchase retried is the same nonce (pays once, as in #20), and a second purchase of the same thing is a new key and a new nonce.
- Your guessing concern is met the same way: the key is 16 to 128 characters the client picks, so a public nonce does not give the terms away to someone trying candidates, as long as the key is random.

The cost is that checking a transfer on chain against its terms needs the key as well as the terms. The receipt can carry both.

It also keeps the replay rule from my last comment intact: the nonce names the terms that were paid under, and the terms in force stay out of the replay key.

On your three points: 2, agreed, a rail without a nonce should say it does not bind. 3, a wallet that signs for itself needs no hook, as ours shows; the SDK clients do. And on vector 3, agreed: plain RFC 8785 with no normalization step is worth a line. Ours does not normalize, which is why 2 and 3 came out different in our run.

What we have not built: our gateway does not check the nonce against the terms today. If the derivation is settled on this thread, I can add that check behind a switch and run your binding vectors against it.

Drafted with AI assistance (Claude); the code is ours.
