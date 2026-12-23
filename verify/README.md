# Checking a paid call

`paid-call.mjs` checks one paid MCP tool call from what the buyer kept,
without trusting the buyer's log or the seller's. Node 20 or later, no
dependencies.

    node verify/paid-call.mjs verify/fixtures/demo.json
    node verify/paid-call.mjs bundle.json --rpc https://mainnet.base.org --fetch-did
    node --test verify/paid-call.test.mjs

The first line reports the signed receipt outcome. Exit status 0 means
the evidence passed the checks performed. A valid `not_executed` receipt
records payment without execution and must have neither a result nor a
result hash. A missing answer alone gives no such information. Older
receipts without an outcome are labelled `unspecified`.

The chain observation belongs to the verifier's report. Rechecking the
same receipt can give a different observation without changing any signed
bytes. Each row identifies the source (RPC origin only), query window,
UTC check time and whether the evidence check completed. Here
`exhausted` applies only to the transaction query. It says nothing about
the history of a tool operation.

| Chain status | Evidence |
| --- | --- |
| `unchecked` | No chain read was made. Check the reason before relying on the report. |
| `matched` | A saved snapshot supplied matching evidence offline. |
| `unavailable` | The requested source supplied no usable answer. The requested verification remains incomplete. |
| `mismatch` | The evidence conflicts with the claim, for example a reverted transaction. |
| `confirmed` | A live RPC supplied matching transfer evidence and a chain tip covering the transfer block. |

The count includes the transfer block (`tip - block + 1`). Apply the
payment rail's finality policy separately. Both `unavailable` and
`mismatch` fail the requested check. A chain observation alone cannot
establish execution of a tool.

[frostyhand's Base Sepolia examples in FSIG #22](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7720870782)
give two different outcomes. These commands use the bundled DID documents.
The optional RPC checks the transfers. It does not establish domain
ownership or verify the seller's account of the execution time.

    node verify/paid-call.mjs verify/fixtures/base-sepolia-case-7.json --rpc https://sepolia.base.org
    node verify/paid-call.mjs verify/fixtures/base-sepolia-case-10.json --rpc https://sepolia.base.org

A bundle is a JSON object:

| member | what it is |
|---|---|
| `offer` | the seller's signed offer (compact JWS), from the refusal of the unpaid call |
| `receipt` | the seller's signed receipt (compact JWS), from the statement on the result |
| `did` | the seller's DID document; or leave it out and pass `--fetch-did` |
| `terms` | optional: the terms object the offer names by `termsHash` |
| `arguments` | optional: the arguments the call was made with, checked against `argumentsHash` in the terms |
| `result` | optional: the tool's result as it came back |

What it checks is listed at the top of the file. In short: the key belongs
to the resource that was paid for; the seller signed the offer and the
receipt; both name the same terms; the payment's nonce is
`SHA-256(JCS({ operationKey, termsHash }))` for receipt version 2.
Historical version 1 receipts use `idempotencyKey` in that input. The
signed version determines the spelling. Mixed fields fail. The payer's signature
covers those terms; the answer is the one the receipt names; and, with
`--rpc`, the transaction spent that nonce for that payer and moved the amount
to the payee.

`fixtures/demo.json` is one call on the INITE gateway paid by an INITE wallet
(inite-ai/inite-billing-service, `npm run demo:paid-call -- --bundle …`).
The gateway and the wallet are the real code. The chain was a stand-in, so
the transaction in it does not exist.

The chain check reads the spent nonce in one of two places. EIP-3009 logs it:
`AuthorizationUsed(authorizer, nonce)` from the token. Permit2 logs nothing
and keeps nonces in a bitmap, so there the verifier reads the arguments of
the call to x402's proxy (`settle` or `settleWithPermit` on
`x402ExactPermit2Proxy` or `x402UptoPermit2Proxy`): the token, the nonce, the
payer, the payee and the amount, then requires the proxy's own event and the
token's transfer. It needs no ABI library, because every argument before the
signature has a fixed place.

`fixtures/base-mainnet.json` is five settlements other people made on Base,
one for each of those five ways, read from a public node. They are not paid
calls of this convention; they show the verifier reads real transactions,
and the test checks the words read from each call against what the token
logged. `fixtures/permit2-calldata.json` is the four proxy calls as viem
encodes them.

`fixtures/base-mainnet-call.json` is one paid call of this convention
settled on Base: 0.02 USDC, transaction
`0xd401e7142ee747101f68265982a3040bf256dc79c25e7da768050e35ab3224b9`. All
eight checks pass on it against two public Base nodes:

    node verify/paid-call.mjs verify/fixtures/base-mainnet-call.json --rpc https://base-rpc.publicnode.com

The gateway and the wallet were the real code (`npm run demo:paid-call --
--live` in inite-ai/inite-billing-service). The keys were local ones, the
tool a stand-in, and `billing.example` in the DID is not a host: the DID
document is in the bundle and cannot be fetched.

Limits. That one call is `exact` by EIP-3009; no `upto` call of ours has
been settled. A Permit2 settlement inside a batch (x402's
`erc20ApprovalGasSponsoring`) is not a call to the proxy, so the verifier
asks the node for the call trace (`debug_traceTransaction`) and reads the
proxy's call from it; a node that gives no trace gets a failure that says
so. Six days of the proxies' logs on Base held 3311 settlements and none
inside a batch, so that path is tested on a real trace put under a made-up
outer call (`fixtures/base-mainnet-trace.json`), never on a real batch. Results are hashed as RFC 8785
writes them: numbers as ECMAScript does (`21.0` is `21`), so a seller whose
serializer keeps `21.0` signs a hash no verifier reproduces. A bundle
whose text holds an integer written out beyond 2^53 - 1, a name used twice
in one object or a string with a lone surrogate is refused before anything
is hashed: a parser changes such text on the way in, and the hash would no
longer name one answer. The one exception is a receipt that says
`unattested`: the seller was paid, delivered such an answer and signed that
it names none, and the verifier reports that instead of failing. A DID document
says who signs today, not who signed last year: keep it with the receipt.
