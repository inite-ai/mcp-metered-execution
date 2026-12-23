@ojusave @VoiceScapee yes, I’d include both denials in the shared client fixture. I’m happy to compare implementations and use your fixture as the reference for these rows.

I ran [your locked fixture at aca2f84](https://github.com/ojusave/mcp-call-outcome/tree/aca2f84b11abb37f3c8330e5408ab523974c68ea) locally on macOS. All 22 tests passed. I also ran the corresponding controls separately with the INITE host and [Billing at a54a317](https://github.com/inite-ai/inite-billing-service/tree/a54a317531ebf36b63ba16df485c7e1ea1140ba3). These were two local runs with simulated settlement, not a cross-connected SDK test.

| Forced start from one held instruction | ojusave | INITE |
| --- | --- | --- |
| 2 workers, atomic claim | 100/100 one transfer | 100/100 one transfer |
| 8 workers, atomic claim | 100/100 one transfer | 100/100 one transfer |
| 2 workers, existing-claim check removed | 100/100 two transfers | Not run |

In our protected races the budget could fund two purchases. We observed one key, signature, tool invocation and transfer per approval. I’d state the invariant as one commit before signing that binds the instruction, approval evidence, key and fee reservation.

Our four worker stops gave these results. After claim or signature, the replacement saw `unknown` and kept the reservation. After the tool returned but before settlement, it saw `unknown`, then `occurred` once we let the original seller request finish. After settlement it recovered the verified answer directly. No replacement signed or sent a paid call.

For the shared payer, B could spend but could neither claim A’s instruction nor read the result while pending or after settlement. Both denied reads stopped at the host, with zero seller lookups. After an explicit continuation grant, one lookup returned the original answer and receipt. The host trusted launcher identities and used one buyer account at the seller. This leaves OAuth interoperability, independent seller authorization and external settlement atomicity open. Without authoritative evidence a reservation can stay pending indefinitely.

Could we keep “denied before lookup” as a host-specific assertion alongside the portable “no result disclosed”? A seller enforcing its own access policy may need to receive the lookup to deny it.
