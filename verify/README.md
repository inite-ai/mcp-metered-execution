# Checking a paid call

`paid-call.mjs` checks one paid MCP tool call from what the buyer kept,
without trusting the buyer's log or the seller's. Node 20 or later, no
dependencies.

    node verify/paid-call.mjs verify/fixtures/demo.json
    node verify/paid-call.mjs bundle.json --rpc https://mainnet.base.org --fetch-did
    node --test verify/

A bundle is a JSON object:

| member | what it is |
|---|---|
| `offer` | the seller's signed offer (compact JWS), from the refusal of the unpaid call |
| `receipt` | the seller's signed receipt (compact JWS), from the statement on the result |
| `did` | the seller's DID document; or leave it out and pass `--fetch-did` |
| `terms` | optional: the terms object the offer names by `termsHash` |
| `result` | optional: the tool's result as it came back |

What it checks is listed at the top of the file. In short: the key belongs
to the resource that was paid for; the seller signed the offer and the
receipt; both name the same terms; the payment's nonce is
`SHA-256(JCS({ idempotencyKey, termsHash }))`, so the payer's own signature
covers those terms; the answer is the one the receipt names; and, with
`--rpc`, the transaction spent that nonce for that payer and moved the amount
to the payee.

`fixtures/demo.json` is one call on the INITE gateway paid by an INITE wallet
(inite-ai/inite-billing-service, `npm run demo:paid-call -- --bundle …`).
The gateway and the wallet are the real code. The chain was a stand-in, so
the transaction in it does not exist and the chain check was tested against
made-up logs, never against a node.

Limits. The chain check is for the `exact` scheme (EIP-3009) only: Permit2
emits no event for a nonce. A DID document says who signs today, not who
signed last year: keep it with the receipt.
