@iseyan @VoiceScapee, I ran both additions locally. The test uses the INITE Billing MCP implementation with simulated settlement. We verified one recovered answer and receipt for K, then delivered the identical `occurred` result to three successive client processes per branch. The first persisted K’s outcome and exited before deciding the held instruction. Each replacement received the same reply and read the local checkpoint. The fixture supplied the intent evidence.

| Persisted evidence | Final state | Extra signer calls / tool runs / transfers |
| --- | --- | --- |
| No decision | One visible held instruction | 0 / 0 / 0 |
| Model suggested retry | One visible held instruction, source still model | 0 / 0 / 0 |
| Application confirmed retry | Duplicate of K | 0 / 0 / 0 |
| User approved a separate purchase, budget 0.03 USDC | Held, original 0.02 already counted | 0 / 0 / 0 |
| Same approval conditions, budget 0.05 USDC | Sent once under a fresh key linked locally to K | 1 / 1 / 1 |

Each invoice tool call cost 0.02 USDC. Recovery was free. We checked the source after each handoff and the number of visible pending instructions after each delivery. The first three rows have identical payment counters, so counters alone would miss a lost instruction or a model suggestion promoted to user consent.

I'd include those assertions in the shared client fixture. No additional wire identifier or outcome value was needed. This covers sequential handoff. Concurrent workers and a crash during the second send remain separate tests.

Drafted with AI assistance (Codex).
