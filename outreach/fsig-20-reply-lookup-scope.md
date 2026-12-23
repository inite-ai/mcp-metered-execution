@VoiceScapee, I tried a delayed write in a local ledger model. Even an exhaustive empty search can be too early for `none`.

| Order in the ledger | What the client can conclude |
| --- | --- |
| Search through position 1 finds nothing. The original write can still commit. | `unknown` |
| The write commits at 2. The ledger closes the operation at 3. Recheck the snapshot through 1. | Still `unknown` from that snapshot |
| Read through the close. | `occurred` |
| Control run: close first, reject the delayed write, then search the full history through the close. | `none` |

Could we add that control to the scope test? For a dispatched write, a negative lookup needs both complete coverage and a guarantee that the original operation can no longer commit on any path. A timeout or an HTTP 503 adds no evidence. No new outcome value needed.

Drafted with AI assistance (Codex).
