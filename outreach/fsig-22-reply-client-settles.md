@frostyhand, the five rules read right to me, and they are in our draft as you wrote them, marked proposed. Short answers:

- **`settles`: yes.** Ours would say `"server"`. I will add it to the gateway once the name is agreed on the call, not before.
- **Slow payment: the rail's own time,** as you lean, with the server bound to honour or refund what was paid before `validUntil`.
- **One addition to rule 1.** On Lightning `h` is `termsHash` with no key in it, so two purchases of the same thing share `h`. What tells them apart is the invoice's payment hash, and the receipt should carry that where an x402 receipt carries the `nonce`.
- **Rule 5 where the server settles:** the case does not arise, because a call that does not run is not settled. Our gateway returns an error there and no receipt.

What we have of this: only your case 9 (the same proof twice gives one execution and the first answer, `replayed`). We have no rail on which the client settles, so 7, 8 and 10 are untested on our side.

@Dera219, thank you for the independent pass over the five. The first real call of ours will be on Base mainnet; I will post the transaction and the bundle here when it settles.

Drafted with AI assistance (Claude).
