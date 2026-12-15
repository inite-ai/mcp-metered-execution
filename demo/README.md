# INITE paid MCP calls

Run `npm start` in the repository root with Node.js 22+ and npm.
The demo fits 80 × 24. At 108 × 24 a clickable outline appears beside
the trace. At 120 × 30 it also groups the steps by phase and leaves room
for a progress line and spacing. Selecting a step reuses the recorded run.
Set `NO_COLOR=1` to disable highlighting. Press `/` for commands,
Tab to complete, Enter to submit. The [Russian guide](GUIDE.ru.md)
also opens with `/guide`. [Each step explained in Russian](STEPS.ru.md) is available through **RU** or `/ru N`. Use `/guide 4` for the two-minute script.

## One operationKey per purchase

Use `/mcp N` for the recorded messages, `/inspect N` for the checks and
`/ru N` for the Russian walkthrough. A JSON-RPC `id` pairs a request with
its reply. The host keeps one `operationKey` for the purchase across RPCs
and restarts. A new purchase gets a new key even at the same price.

| Step | Where to look | Who writes it and why |
| --- | --- | --- |
| 2–3 | `params.arguments` vs `params._meta` | The tool takes the invoice ID. The host declares MCP version, client info and capabilities separately. Support for x402 grants no permission to spend. |
| 3–4 | `result._meta["ai.inite/paid-calls"]` | The seller refuses the unpaid call and signs the terms. The host checks the offer in that same reply. |
| 5–7 | `params._meta["ai.inite/paid-calls"].operationKey` | The host saves the key and approved `termsHash` before sending. The wallet binds them in the signed nonce, `SHA-256(JCS({operationKey, termsHash}))`. |
| 7 | `params._meta["x402/payment"].extensions["payment-identifier"].info.id` | x402 carries the same value. Billing checks the authorization and removes the payment proof before forwarding. |
| 8 | `result._meta["x402/payment-response"]` and `result._meta["ai.inite/paid-calls"]` | The seller returns settlement and a signed receipt. Only the observer captures this reply. The buyer times out. |
| 9 | `io.github.kingyewchoo/get-outcome` → `params.operationKey` | A fresh process reads the checkpoint and asks Billing for the saved purchase. Only the key and MCP metadata travel. The authenticated buyer and seller scope the lookup. |
| 10, 13 | Same key or new key? | A changed key breaks the nonce check. Replaying the original paid request after repricing returns the same receipt. Compare steps 8, 9 and 13. |
| 20 | `savedResult._meta` | Remove only the two payment entries for the result hash. Drop an empty container. Keep other metadata. Adding lookup status inside the answer breaks verification. |

[MCP metadata](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)
provides the container. The paid-calls fields are an INITE draft.
[FSIG #20](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/20)
discusses `params._meta["io.github.kingyewchoo/call-outcome"].operationKey`
on a tool call. This profile already carries it in paid-calls and does not
add another copy there. The lookup and saved answer are proposals under
[#20](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/20)
and [#22](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22).
HTTP checkout can use an `Idempotency-Key` header. MCP also works over
stdio and has no such required header.

`/recovery` opens step 9. The local demo runs the Billing gateway handler
with a preset test caller. It does not contact a live seller. `/run 12`
models a single-use MPP proof and an evicted answer. `/run 10` models
payment without execution. Both run offline.

## Choose an identity

| Command | Effect |
| --- | --- |
| Enter on the home screen or `/agent` | Sign in with the existing local P-256 key and read this agent’s own Base wallet. No browser required. When already signed in, Enter refreshes the balance. |
| `/agent register` | On first use, publish a new agent DID with INITE Auth and open a separate live wallet via the Billing MCP tool `wallet`. Subsequent runs reuse the saved key. |
| `/login` | Personal delegation via OAuth code + PKCE. Choose **Sign in with a passkey** in INITE Auth and approve `wallet:pay`. Billing’s `wallet_balance` may register a pending agent. The owner separately approves limits in INITE ID. |
| `/whoami`, `/wallet` | Show the current session and last reading, or fetch a new balance. A self-agent’s `wallet` tool opens a wallet on first use. |
| Esc or `/cancel` | Stop waiting for Auth or Billing in the interactive console. A new login supersedes an older attempt. |
| `/logout` | Forget the in-memory token and balance. The remote grant, registration and local keys remain. |
| `/demo` | Start immediately using disposable funds. No live identity required. |

**Key storage.** The self-agent key in
`~/.config/inite/paid-calls/agent.json` controls the agent wallet.
The file is unencrypted, created with mode 0600. Protect it, keep it out
of recordings, and leave the demonstration wallet unfunded. A separate
`client-id` file identifies the public OAuth client for personal delegation.

The CLI checks the issuer signature, audience, client, expiration and
agent identity. For a self-agent it verifies the public key against the
DID document. For personal delegation the agent is in `act.sub`. Passkey
enrollment by email alone cannot prove a passkey sign-in. If the browser
shows an error without returning a code, press Esc in the empty editor or
type `/cancel`. An interactive session stays usable throughout.

Auth serves OAuth. The local MCP adapter `auth_session` reads verified identity
fields. INITE Billing serves the live wallet over Streamable HTTP at
`https://billing.inite.ai/mcp/wallet`. The CLI calls only the balance or
wallet tool. The live account is never used to submit or sign a purchase.
The test process receives a short hash of the identity. Its spending
authority comes from a separate local grant.

## Inspect the active session

Click **Details** on the agent card for the full annotated exchange.
**Requests** or `/requests` opens a clickable index. Use `/request N`
for one entry, then Back or Esc to return. Each entry explains the goal,
route, selected request fields and result. HTTP entries include the
observed status and elapsed time. The SDK may try an optional GET event
stream. Billing returns 405 on that route and serves the MCP calls via POST.
Local verification steps are labeled separately. The journal omits secrets
and resets on logout or a new login. It cannot inspect private browser traffic.

## Follow a purchase

`/demo` uses the pinned Billing wallet and gateway with in-memory storage,
a local balance ledger and simulated settlement. `/fork` runs the same
purchase with a disposable Anvil node bound to loopback. It reads Base
block 68168062 from PublicNode, checks the pinned block hash, funds a
fresh test account on the fork, and uses the Base USDC contract there.
The node exits after the run. RPC failures are reported without silently
substituting simulation. No command submits a transaction to mainnet.

The console records the run before you present. The host talks to one
seller MCP endpoint. This demo uses Billing and two private stdio tools
behind that endpoint. A server can implement both roles itself.

Enter advances. Short **PLAYBACK** intervals illustrate each call. Step 8
separates transfer confirmation from the host waiting for delivery.
These intervals are scripted for presentation. Enter or Esc skips the
current wait. Direct jumps, inspection and piped output stay instant. Use `b`
and Enter to go back. `/steps` lists steps and `/step 9` jumps to recovery.
Click **Details** or use `/inspect 8` to see roles, hashes and raw amounts
in millionths of a USDC. Click **Back** or press Esc to return. `/roles`
describes all participants. Inspection never re-executes the call.

Click **MCP JSON** or use `/mcp N` for the recorded JSON-RPC messages.
Open `/mcp 2` to see the host declare x402 support on `server/discover` and
Billing accept prepaid and x402. The host repeats its capability on
`tools/list` and `tools/call` because this gateway is stateless. Both
listings include the seller’s fixed price of two `ai.inite/credit` units.

Steps 3 and 4 show **one exchange**. Request #3 carries no spending
authorization. The seller returns a tool result with `isError: true`. The host reads
the signed USDC amount from that same reply. It never converts credits
or interprets an insufficient-credit message as a payment instruction.

The paid trace uses [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)
with the official TypeScript SDK 2.4.0 stdio server. Every request carries
protocol version, client information and client capabilities. There is no
initialization handshake. The live Auth and wallet commands remain separate.

[Paid Calls 0.3](../seps/0000-paid-calls.md#refusal) is an INITE draft.
The seller MCP server owns the reply. Billing supplies the tariff,
signed terms and settlement. The server returns the
[x402 v2 MCP challenge](https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/mcp.md)
in `structuredContent` and in `content[0].text` as identical JSON.
The console folds the duplicate text. The draft adds the available
methods and signed terms under `result._meta["ai.inite/paid-calls"]`.
Billing generates this reply directly. The [local transport](seller-endpoint.mjs)
passes the JSON-RPC response through unchanged. An older checkout that
returns `-32402` will fail this demo at the quote step.
For a purchase the SDK supplies the complete tool result before signing.
The verifier retains `resultType` and server metadata when hashing it.
[SEP-2007](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2007)
is a closed proposal.

Open `/inspect 4` for the canonical arguments, the Billing terms before and
after adding `termsId`, and the full digests. Steps 11 and 12 compare fresh
quotes. On steps 14–19, **changed** compares the copy with step 4. **PASS**
means the verifier's calculation matches the field it checks. On step 15 the
edited arguments match the edited field, but the whole set of terms no
longer matches the seller's signature.

Compare `/mcp 6` and `/mcp 7` for the refused and accepted authorizations.
Payment signatures are redacted before export. The screen abbreviates seller
signatures. Use PgUp and PgDn to read the full exchange.

| Time | Steps | Evidence |
| --- | --- | --- |
| 0–35 s | 1–4 | The test wallet holds 1 USDC. Billing lists prices during discovery. One unsigned call gets a PaymentRequired result and a signed offer. The tool has yet to run. |
| 35–55 s | 5–6 | The wallet checks a 0.05 USDC limit and signs the exact 0.02 USDC fee once. The harness changes only the amount on a copy to 0.01. Billing rejects the mismatch without a transfer. |
| 55–75 s | 7–8 | Both screens show request #5. The server accepts the authorization and runs one lookup. The invoice still has 15 USDC due. On step 8 the server settles the 0.02 USDC fee and saves the result and receipt. The harness drops the reply. The observer sees it in `/mcp 8`. The host sees only ETIMEDOUT. |
| 75–90 s | 9 | A new client process restores operationKey. The local lookup returns the original receipt and answer without sending any payment. Compare Receipt SHA-256 across steps 8, 9 and 13. |
| 90–100 s | 10–13 | Change the purchase key to show a nonce mismatch. Restore the key and switch to invoice_status at the same fee. Billing rejects the different tool. Raise the catalogue price and retry with the original key. The recovered receipt still says 0.02 USDC. |
| 100–120 s | 14–20 | Show one mutation and jump to `/step 20`. The verifier checks the same recovered invoice and receipt. Simulation uses seven checks. The fork adds a check against Anvil logs. |

### Two different kinds of rejection

Compare `/mcp 7` and `/mcp 10`. The rejected request changes the purchase
key in both paid-calls and x402 payment-identifier. The wallet signature and fee stay fixed.
Billing derives the required nonce from the key and terms hash, compares
it with the signed nonce and returns `invalid_payment` before execution.
In `/mcp 11`, the host gets a signed x402 quote for `invoice_status`
at the same 0.02 USDC fee as `invoice_balance`. Compare the second
request with `/mcp 7`. Only `params.name` changes within the call
parameters. Billing finds the original key and rejects the different
call fingerprint before serving any stored result. See `/inspect 11`
for both fingerprints. The original call still replays in `/mcp 13`
after repricing. Use `/run 14` to test the tool change separately.

Steps 14–19 run the buyer verifier offline on fresh copies of the export.
Step 14 changes the invoice ID. Step 15 changes the ID and updates its
arguments hash correctly. The new hash changes the terms, so the signed
offer still detects the edit. The remaining copies substitute the buyer’s
address, the new price, a zero debt and a damaged receipt signature.
Each screen reveals the edit, the buyer’s comparisons and the verdict in
order. The local verifier records the canonical JSON it actually hashes
and the reference it compares against. Use `/inspect N` to see all seven
checks, the exact inputs and full digests. Use `/save` for the untouched
original. These offline checks do not halt a payment or query the chain.
On steps 6, 10 and 11, Billing checks the actual request before forwarding.
The server returns the rejection shown in `/mcp 6`, `/mcp 10` or `/mcp 11`.
The historical forecast is available through `/check` and case 13 only.

`billing.test` identifies the local seller in signed evidence only.
The local gateway receives the request directly and the invoice service
runs over stdio. The historical `billing.example` DID is checked against
the supplied document. Neither name establishes control of a public domain.

## Check the scenarios

`/scenarios` lists the matrix. Use `/run N`, `/run all`, `/case N`,
`/coverage` and `/failures`. Eight cases exercise Billing, three mutate
evidence, and one independently checks the Base example. Case 4 uses
the same local lookup as step 9. Cases 2, 3 and 5 exercise Billing's
existing x402 replay. Cases 10 and 12
are **draft models** of client settlement before failed execution and
credential-free MPP lookup. Case 12 first recovers the signed result, then
discards the saved result and looks up the same purchase again. The second
lookup reports `occurred` with `answer: "unavailable"` and the original
receipt. The payment and execution counters stay at one. Neither model
makes live MPP calls.

`/check` works without dependencies. `/run 13` runs this repo’s second
verifier against the saved transaction and recorded block timestamp.
`/run 13 rpc` checks the same 39 conditions including seven on-chain
checks against both mainnet.base.org and base-rpc.publicnode.com.
Check the listed sources before describing a result as live.

`/save recovered.json` writes a new private file containing the recovered
test bundle. Verify it with `node verify/paid-call.mjs recovered.json`.
Use `/clear` for the home screen or `/exit` to close the console.

## Automation

```sh
npm test
npm run typecheck
npm run scenarios
npm run test:fork
npm run test:rpc
node demo/paid.mjs demo --auto
node demo/paid.mjs demo --json --save recovered.json
node demo/paid.mjs check --json
```

The fork and live RPC tests require network access. The batch demo accepts
`--billing DIR` for a trusted compatible checkout after dependency setup.

## Editor

Use Ctrl+J for a newline. Pasting in a terminal with bracketed paste
inserts the text as one edit. Only `/note` accepts a multiline argument.
Notes and history stay in memory until exit. They are excluded from `/save`.

| Keys | Action |
| --- | --- |
| ↑ / ↓ | Move between visual rows, then through command history. Down restores the draft. |
| Shift + arrows | Extend the selection. |
| Ctrl+← / Ctrl+→ or Alt+B / Alt+F | Move by word. |
| Home / End or Ctrl+A / Ctrl+E | Go to the start or end of the line. |
| Ctrl+X / Ctrl+Y | Cut the selection or paste from the editor's own buffer. |
| Ctrl+U / Ctrl+K / Ctrl+W | Cut to line start, to line end or back one word. |
| Ctrl+Z / Ctrl+R | Undo or redo. |
| PgUp / PgDn | Scroll the current result and earlier screens. Esc returns to the current result. |

## Setup

The console starts without installing anything. The first login or Billing run needs
network access for npm, GitHub and Prisma. It uses `npm ci` with dependency
scripts disabled in `demo/`, then explicitly generates the Prisma client
without a database engine. No external database, separately cloned repo
or account is required. The package lock pins
[Billing at 98f18de](https://github.com/inite-ai/inite-billing-service/tree/98f18de9b8cb475b69faa7706661a87267101357).
Rehearse once while online. Subsequent runs reuse the local installation
while the lockfile is unchanged. Each purchase runs in its own process,
so signing keys and counters start fresh. A failed run leaves the last
successful trace intact.
