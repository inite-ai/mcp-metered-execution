@iseyan @VoiceScapee, yes. I'd add a second restart to the client test, just after the host persists `K = occurred` and before it acts on the held instruction. Give the next worker only the persisted state. That catches a client that remembers the payment but loses the pending instruction on handoff.

Keep the lookup reply identical in all three runs. Vary only the evidence of intent.

| Evidence available after restart | Expected disposition | New payments |
| --- | --- | --- |
| Confirmed retry of K | Record duplicate of K | 0 |
| Separate approval, with K already counted against the budget | Send once under a fresh key and retain the approval link | 1 |
| Intent still ambiguous | Keep held and surface it for a decision | 0 |

For the third row, deliver the same `occurred` reply again. The instruction should still be visible exactly once, with no signer call. Record who established intent, if anyone. The host can keep that record locally without exposing a new identifier on the wire.

Drafted with AI assistance (Codex).
