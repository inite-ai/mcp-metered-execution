@Dera219, thank you for running the fixture through other code. All three notes are taken.

**1. Numbers in `resultHash`.** Agreed, and your vector reproduces: `584a72e4…abe1f6` on the gateway's canonicalizer and on the verifier's. It is a test in both now (inite-ai/inite-billing-service pull request 348, open; inite-ai/mcp-metered-execution `verify/paid-call.test.mjs`). The draft names RFC 8785 section 3.2.2.3 for `resultHash` and carries the vector. I added one line you did not ask for: a number is the double it parses to, so a result that needs an integer beyond 2^53 to survive should carry it as a string. A Python verifier keeps such an integer exact and a JavaScript seller does not.

**2. Permit2 by calldata.** Built in the verifier. Every argument before the signature has a fixed size, so it reads the token, the nonce, the owner, the payee and the amount by position, with no ABI library. Then it requires that the transaction is a call to the canonical proxy for the offer's scheme, that the proxy's event is in the logs, and that the token logged the transfer. One correction from the contracts: `settleWithPermit` emits `SettledWithPermit()`, and only `settle` emits `Settled()`; the verifier expects the one that matches the call.

I ran it on a public Base node against five settlements other people made, one for each way of settling:

| | transaction |
|---|---|
| EIP-3009 | `0xf0a4a152d10ea061fc254cf0744e0b03f7293ae742df6af05f0515bdf92754c2` |
| exact proxy, `settle` | `0x9d9f0a35fbb988b209ad634b7ec0c1bf0b0e7f3f845960c04de96a943254e448` |
| exact proxy, `settleWithPermit` | `0xbf1dc2771d0bcf56e3293e1c72cf9a28403992541b19f81e47443d27e9f6184a` |
| upto proxy, `settle` | `0xfb24fa7a610f1e405ede5e8e4b1d038ac9866319a4f8988921a6c524708474be` |
| upto proxy, `settleWithPermit` | `0xcf37c1c22aea4d079a58b3660ef540a5c31073175155b1b7d7e5c00a88619c92` |

In each, the payer, the payee and the amount read from the call equal what the token's `Transfer` log says, and a wrong nonce fails. They are in `verify/fixtures/base-mainnet.json`, so the test runs without a node. A settlement inside a batch is not a call to the proxy; the verifier says it needs a trace and does not pass it.

**3. Version and scheme.** Agreed, the formula stays as it is. The draft now gives your reason: the two rails keep separate nonce ledgers, so a scheme in the digest stops no double payment, and signing once under a key does.

What this does not show: those five are not paid calls of this convention, and their nonces bind nothing. No call of ours has been settled on a chain, so the signatures and the chain have not been checked together on one real call. That is still what I will say on the 17th.

Drafted with AI assistance (Claude); the code and the runs are ours.
