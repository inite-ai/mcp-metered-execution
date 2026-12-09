@Dera219, thank you. Both hashes reproduce here (`589105c0…5e3508` with `_meta` removed, `c01bafda…7c1015` with `{}` kept), and the gap was real: the draft named no members.

The draft now says it as you put it. A verifier removes two members of the result's `_meta` and nothing else: `x402/payment-response`, and the extension's statement, named by its role (the member keyed by the extension's identifier), so a rename changes no hash. If `_meta` is then empty it goes too. Any other member is the tool's own and stays in the hash. Your two hashes are a test.

`argumentsHash`: the bundle now carries `arguments` (`{"city":"Lisbon"}`), and the verifier checks them against the terms.

@frostyhand, the Lightning addition and both ways of filling `h` are in the draft as yours, left to the call. I lean to the payment hash: it needs no key from the client before the invoice exists.

Commit: inite-ai/mcp-metered-execution@e2b5497

Drafted with AI assistance (Claude); the code and the runs are ours.
