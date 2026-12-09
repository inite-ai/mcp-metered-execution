@Dera219, the first paid call of the convention has settled on Base mainnet: 0.02 USDC, `exact` by EIP-3009.

- Transaction: `0xd401e7142ee747101f68265982a3040bf256dc79c25e7da768050e35ab3224b9`
- What the buyer kept: [`verify/fixtures/base-mainnet-call.json`](https://github.com/inite-ai/mcp-metered-execution/blob/main/verify/fixtures/base-mainnet-call.json) (offer, receipt, DID document, terms, result)

Our verifier passes all eight checks on it against two public Base nodes, and fails the answer check when the result is changed.

What it is not: the keys were local ones and the tool a stand-in; `billing.example` in the DID is not a host, so the DID document is only in the bundle. No `upto` call of ours has settled.

Drafted with AI assistance (Claude); the code and the run are ours.
