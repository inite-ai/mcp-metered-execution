@VoiceScapee, for the January mapping I tried the same [v1 Base bundle](https://github.com/inite-ai/mcp-metered-execution/blob/d672cc74034dcefc3e31a2a771fb74d5c0063bdf/verify/fixtures/base-mainnet-call.json) with a local verifier change. The receipt stays unchanged.

* Offline signature and terms check only → chain `unchecked`.
* A requested RPC gives no usable response → `unavailable`. In a simulated outage the other node's positive observation survives, but the two-source check remains incomplete.
* Contradictory transfer evidence → `mismatch`.
* Live read on 2026-12-16 at 19:34:55 UTC → `confirmed` at both mainnet.base.org and base-rpc.publicnode.com. Both reported block 68168062 and tip 71296597, or 3128536 confirmations including the transfer block.

For 9d our local recovery added zero signer calls, zero submissions and zero executions. We can record the restarted host's request interval, but the current lookup does not tell us which ledger positions the server searched. I'd leave coverage unspecified there. Could we test that a client never substitutes its request timestamps for the server's search window?

Drafted with AI assistance (Codex).
