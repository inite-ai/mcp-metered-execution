# INITE paid MCP calls

Run `npm start` in the repository root with Node.js 22+ and npm.
For screen sharing, use an 80 × 24 terminal with a large font. Enter
`/demo` for a simulation or `/fork` for a local Base fork. Both start
in presentation mode. Use **←** and **→** to move between slides or
**End** to jump to the final proof. The buyer and seller stay on opposite
sides of the screen. For an edited copy the original stays on the left.

Read the exchange below each diagram from top to bottom. On step 3 the
agent finds the x402 offer in the refusal. Step 4 shows
the selected terms in that reply. Billing combines the tool and argument
digest with the seller’s amount, currency and payee, then adds a terms ID.
The agent hashes the full terms and checks the seller’s signed offer locally.

**Space** opens the captured JSON-RPC messages. Select a row marked **▸**
to open that message directly. Inside the viewer use **← →** for messages,
**↑ ↓** or **PgUp/PgDn** to scroll and **Tab** to jump between fields.
On step 4 the viewer starts at the selected terms. **Home** shows the
start of the reply. **Esc** or **Space** returns to the same slide.
The viewer abbreviates duplicate JSON and long seller signatures.
The payment signature is redacted before the trace leaves the worker.

On step 5 **Space** opens the local wallet call. Use **→** to see the
canonical nonce input, the EIP-3009 fields and the two entries for
`params._meta`. The last tab opens at the two copies of the purchase
key. **Home** scrolls to the start. No MCP request goes out on this step.

The host generates `call_` plus 16 random bytes in hex for a new purchase.
Retries reuse that key. The seller supplies the signed terms in reply #3.
The wallet checks the quoted 0.02 USDC against the local 0.05 USDC cap
from step 1. Both `authorization.value` and the outgoing `max.amount`
equal the quoted 20000 atomic units. The local cap stays in the wallet.
The wallet signs a transfer authorization whose nonce is the SHA-256
digest of the canonical JSON object containing `operationKey` and `termsHash`.
Slides abbreviate each key or digest. Verification uses the full values.
Use `/trace` to switch to the detailed trace and back at the same step.
Below 68 columns or 17 rows the console uses the scrollable trace.
At 108 × 24 the detailed trace also has a clickable outline.
Set `NO_COLOR=1` to disable highlighting. Press `/` for commands.
The [Russian guide](GUIDE.ru.md) opens with `/guide`. Use `/ru N`
for [individual steps](STEPS.ru.md) and `/guide 4` for the talk.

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
In the detailed trace, click **Details** or use `/inspect 8` to see roles, hashes and raw amounts
in millionths of a USDC. Click **Back** or press Esc to return. `/roles`
describes all participants. Inspection never re-executes the call.

In the detailed trace, click **MCP JSON** or use `/mcp N` for the recorded JSON-RPC messages.
Open `/mcp 2` to see the host declare x402 support on `server/discover` and
Billing confirm support. The host repeats its capability on
`tools/list` and `tools/call` because this gateway is stateless.
The host declares only x402. Billing calculates each tool's Base USDC price
before replying. The catalogue shows `20000` atomic units (0.02 USDC).
The agent checks the signed offer for the actual call and matches the
payment method by name. The slides read the index from that reply.

Steps 3 and 4 show **one exchange**. Request #3 carries no spending
authorization. The seller returns a tool result with `isError: true`. The host reads
the signed USDC amount from that same reply.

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
| 75–90 s | 9 | A new client process restores operationKey. The local lookup returns the original receipt and answer without sending any payment. Follow the same receipt fingerprint on steps 8, 9 and 13. |
| 90–100 s | 10–13 | Change the purchase key to show a nonce mismatch. Restore the key and switch to invoice_status at the same fee. Billing rejects the different tool. Raise the catalogue price and retry with the original key. The recovered receipt still says 0.02 USDC. |
| 100–120 s | 14–20 | Show one mutation and press End to jump to step 20. The verifier checks the same recovered invoice and receipt. Simulation uses seven checks. The fork adds a check against Anvil logs. |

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

Use **`/proposals`** for a protocol discussion. `/proposals 43` shows
the client and server obligations under discussion when a write succeeds
and payment fails. The JSON shows proposed lookup fields only. Read
[the draft](../seps/0000-paid-calls.md#recovery-after-dispatch-proposal-for-discussion)
and [portable examples](../verify/fixtures/paid-recovery.json). Opening
a proposal requires no account, wallet, server process or RPC connection.

Use `/scenarios 1` through `/scenarios 5` to browse. Enter advances one
group and `b` goes back. Try `/run 40`, `/run 27-35` or `/run all`.
`/case N` compares this session’s observation with the proposal where
one exists. Enter returns to the list. `/coverage` summarizes this session.
`/limits` lists reproduced limitations. A **LIMIT** counts as a successful
reproduction, even when the observed reply differs from the proposal.
`/failures` lists unexpected failures. These counts measure test execution
only. They do not certify protocol conformance.

| Cases | Question |
| --- | --- |
| 1–14 | Can the client verify and recover one purchase across retries, restarts, price changes and concurrent calls? |
| 15–26 | What distinguishes a second purchase from a retry? How do stale offers, wallet policies and payment deadlines affect the call? |
| 27–35 | What can a lookup establish before delivery, while processing, after settlement, after losing the answer and after a seller restart? |
| 36–48 | Did the tool apply a write? Can the host distinguish a tool error, incomplete input, failed settlement and loss of the reply? |
| 49 · 9d | Can the host recover after a restart and a price change without another signature, transfer or execution? |
| 50 · scope | Can a delayed write commit after an exhaustive lookup found nothing? |
| 51 · 9457 | Can an HTTP error or a diagnostic alone prompt the host to sign? |
| 52 · held | Does a held instruction survive repeated recovery without losing who confirmed intent? |
| 53 · race | Can two agents both sign one user instruction? |
| 54–55 · signed, settled | What can a replacement recover after a signature or settlement? |
| 56–57 · group, funded | Do independent purchases share one wallet cap across agent DIDs? |
| 58 · eight | Can eight permitted workers consume one approval twice? |
| 59 · claim | What survives a crash before the signer is called? |
| 60 · tool | Can an in-flight request finish after its caller dies? |
| 61 · authority | Can a second spender claim a task or read its result without permission? |
| 62 · stale | Can two workers persist different keys against one approval? |
| 63 · window | Can an exhaustive search of positions 0–2 resolve a purchase at position 3? |

The 58 checks include 54 local runs using the pinned Billing code,
three changes to copies of historical evidence and an independent Base
snapshot check. Cases 19–23 exercise local wallet policy. Case 35 starts
two seller processes in sequence and copies two simulated storage rows.
It does not exercise a database crash. Cases 36, 40, 43 and 47 use a
disposable `create_invoice` tool. An observer checks the ledger directly
for exactly one draft. The test harness injects the failures.
Submitted transactions and confirmed charges are counted separately.
The local balance is derived from confirmed test rows.

Run **`/run 9d`** (case 49) to compare recovery with a separately approved
purchase. A replacement client reads the checkpoint and sees a revised signed
offer. The original lookup restores the 0.02 USDC receipt. The **Recovery only**
row reports the change in signer calls, tool runs and transfer submissions.
All three must stay at zero and the confirmed balance must stay at 0.98 USDC.
Only then does the harness simulate fresh approval for the same arguments at
0.03 USDC with a different key. The two purchases total 0.05 USDC.
Use `/case 9d` to review the observation without executing the scenario again.
This local run uses a simulated chain. See the [interoperability proposal](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7779713397)
for the separate client-settled example on Base Sepolia.

Case 9d deliberately interrupts the first read of the saved answer. Billing
returns `unknown` and `observation.exhausted: false`. A second lookup with
the same key succeeds. Read `/mcp 9` in the main demo for the complete
server response. The window covers the current record for this buyer,
seller and key. It says nothing about the tool's history.

**`/run scope`** compares two orders of
events in a simulated invoice ledger. A delayed write can still commit after
an empty search. In the control the ledger closes the operation first,
rejects the late write and reports `none` after a complete read through closure.

**`/run held`** delivers the same verified `occurred` reply to three consecutive
client processes in each branch. The first exits after recording the original
outcome. Its replacements read a local checkpoint. With no decision or a
model suggestion, one instruction stays visible. An application-confirmed
retry becomes a duplicate. For a separately approved second lookup, the
first 0.02 USDC counts against the total budget. A 0.03 cap holds the
instruction and a 0.05 cap permits one new 0.02 payment under a fresh key.
The fixture supplies the local decisions and uses simulated settlement.
**`/run 53-57`** uses one disposable user wallet. The fixture gives
the user an opaque account ID and the wallet a separate ID. Each agent has its own
signed test grant. The host separately controls which agents can work on
each instruction. Both workers read the same initial snapshot in case 53.
A single local commit claims the instruction, reserves the fee and stores
the fresh `operationKey` before signing. The other worker sees the same key.

Cases 54 and 55 terminate the requesting process after the second signature
or after settlement, respectively. An explicitly authorized replacement
uses the same seller account and looks up the persisted key. An unknown
outcome keeps the fee reserved. A matching signed receipt completes the
purchase. The wallet, broker and seller survive both process exits.

In 56 and 57 each agent has its own approval for the same 0.02 USDC lookup.
A 0.03 wallet cap admits one purchase. A 0.05 cap admits both under different
keys. The host reserves funds before asking Billing to sign. The local
Billing wallet also checks its own shared cap. A separate test calls
Billing without the host guard and confirms that the second agent cannot
reuse the first purchase key or exceed the cap with a new one.
The harness uses a private directory
per wallet and atomic hard links on one filesystem. It tests process loss
and concurrent claims. Distributed coordination, power loss and live Auth
or custody failover are outside the fixture.

**`/run 58-61`** adds four controls. Case 58 gates eight processes on
the same held snapshot. Run `node demo/repeat-races.mjs` from the root
for 100 runs each of cases 62, 53 and 58. Each run has enough room for
two purchases but only one approval. Both protected cases must produce
one signature, tool execution and confirmed transfer.

Case 59 stops the worker immediately after reservation. Case 60 pauses
the original seller after the invoice tool returns, kills the requesting
worker, checks for `unknown`, releases the seller and verifies the result
under the same key. No authoritative outcome can mean an indefinite hold.

Case 61 checks both claim and result access while pending and after
settlement. Before an explicit continuation grant, agent B's read must
produce zero seller lookups. After the grant, B verifies the original
answer with one lookup. A separate buyer account submits the same key
to the local Billing gateway while pending and after settlement. Both
lookups return `unknown` without the answer or receipt. The fixture
supplies both identities locally. This covers buyer scoping and local
host policy. OAuth interoperability remains untested.

**`/run stale`** uses an isolated test worker for the negative control.
Both processes read one held instruction before either proceeds. Each
persists an independent reservation without checking for an existing
claim at commit. Both fees fit the 0.05 USDC cap. The harness requires
two distinct stored keys before signing, two verified receipts and two
confirmed local transfers. REPRODUCED means the intentional defect was
observed. Compare with `/run race` (one transfer) and `/run funded`
(two separate approvals). A stale status alongside a saved key must
preserve the fee and permit recovery only.

**`/run 9457`** pairs a simulated HTTP 503 with a local signed quote.
The demo adds an optional `structuredContent.problem` to a copy of the
refusal. This [proposed profile](../seps/0000-paid-calls.md#refusal)
leaves the actual Billing response intact. Removing the challenge from
`result._meta` prevents offer selection. No signature or transfer occurs.

**`/run window`** models an interrupted read and a complete read of
positions 0–2. Both miss the answer at 3. Trying either the original or
a fresh key for the same approval leads only to a lookup of the original
key. A later read through 3 finds the answer. Compare with `/run 9d`,
where Billing actually checks a single retained record.

The five models cover a payment without execution (10), recovery without
retaining a one-use credential (12), an optional quote deadline (48)
an authoritative ledger closing an operation (50) and range preservation (63).
Case 12 drops the answer after successful recovery. A second lookup
returns `occurred`, `answer: "unavailable"` and the original signed
receipt. These models use no live MPP endpoint.

`/check` works without dependencies. `/run 13` runs this repo’s second
verifier against the saved transaction and recorded block timestamp.
`/run 13 rpc` checks the same 39 conditions including seven on-chain
checks against both mainnet.base.org and base-rpc.publicnode.com.
Each RPC has a dated observation with its own block height and confirmation
count. An unavailable source leaves the two-source check incomplete.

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
[Billing at a54a317](https://github.com/inite-ai/inite-billing-service/tree/a54a317531ebf36b63ba16df485c7e1ea1140ba3).
Rehearse once while online. Subsequent runs reuse the local installation
while the lockfile is unchanged. Each purchase runs in its own process,
so signing keys and counters start fresh. A failed run leaves the last
successful trace intact.
