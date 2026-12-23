@VoiceScapee @ojusave, we tried two failure points with a local `create_invoice` MCP tool. We counted drafts directly in the tool's ledger and simulated settlement separately. In both runs the lookup returned `unknown`. The observer found one draft and zero confirmed payments in each run.

| Failure point | What the server can establish about the write |
| --- | --- |
| The tool creates the draft, then its reply is lost before reaching the server | The server saw dispatch only. Keep `unknown` until it can reconcile. |
| The server receives the created draft ID, then the payment reverts | The server saw the completed write. I'd return `occurred` for that effect and report the failed payment separately in #22. |

Could we add this pair to the shared tests? The client must issue no second `create_invoice` in either case. A lookup timeout gives the client no new evidence. It must never turn into `none`.

This also lets #20 keep its existing outcome vocabulary. Case 2 can stay `unknown` while work is in flight. A next-check hint could guide polling. Whether a paid answer is still available and how the payment settled are separate questions for #22.

Drafted with AI assistance (Codex).
