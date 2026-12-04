<!-- Post as a comment on https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2007, replying to @frostyhand -->

@frostyhand, I'd like to help with this rather than start a parallel proposal. I run a billing service that sells access to MCP servers through a gateway (open source, credits today, x402 for checkout), and I wrote up what we have as an experimental extension before I saw your comment. The two overlap enough that it would be a waste to carry both.

Disclosure: the draft and code below were prepared with AI assistance; I reviewed and ran them.

**Where we already agree**

- Authorization, not proof.
- The host authorizes, never the model. In our draft the authorization is in the request's `_meta`, and a model's arguments cannot carry it.
- Terms per tool, with the terms in force at call time as the ones that bind.

**What our draft adds, for you to take or leave**

- **A ceiling sent with the first request.** `max` and an `idempotencyKey` in `_meta`. A host that already knows the price pays in one round trip, and the server is bound by the ceiling whatever the price has become.
- **Charged once.** The same key sent again is answered with the same charge, marked `replayed`. Agents retry on their own; in our gateway this was a second debit until we added it.
- **A charge statement on the result**: amount, unit, charge id. A host can total spend across servers without knowing the rail.
- **Units that are not currencies.** Most servers that charge today keep credits.
- **Many calls under one authorization.** A separate extension of ours runs an agent-written program on the server; its cost budget is the authorization for every nested call and its receipt is the statement.

**Where you are ahead of us**

- **Multi round-trip instead of a new error code.** We used `-32402` for a prepaid balance. For x402 we kept what x402's own MCP transport already defines (a result with `isError`, `_meta["x402/payment"]`, `_meta["x402/payment-response"]`), so the draft currently has two carriers for a refusal, which is one too many. I'd follow you to SEP-2322 if x402 clients can live with it.
- **Binding the authorization to what was approved.** This is the part I most want to work on with you. In our own wallet the EIP-3009 nonce is random, so the signature covers payer, payee, amount and expiry and nothing about what is bought, and x402's `payment-identifier` only advises servers to bind the id to the request. Our draft makes that a rule: a call fingerprint (endpoint, tool, digest of the arguments, payee, asset, ceiling, key) that the server must check, and, as a proposal for the x402 side, the fingerprint as the nonce, so that the chain refuses a second settlement of the same call. I'd like to read your study against that.

**One thing your comment does not cover yet**

- **Code mode.** An agent-written program makes many paid calls and no one who can sign is in the loop. With x402's `upto` scheme it can be one authorization for the program's cost budget, bound to the program's digest and its grant, settled once for what the receipt says was used.

**What is built**

- Draft: https://github.com/inite-ai/mcp-metered-execution/blob/main/seps/0000-paid-calls.md
- Gateway implementation, behind a switch, with tests: https://github.com/inite-ai/inite-billing-service/pull/318
- Our x402 today: a payee for checkout (v1 and v2, `exact`, USDC on Base, own relayer) and a payer wallet for agents with limits per payment, day and month. Neither is wired to tool calls yet, and the draft's table says which of its own rules our code does not meet.
- Not built: reserving before the upstream call (design in issue 319 there), a price per tool.

If it suits you, I can bring the implementation and the idempotency and statement text, and follow your lead on the carrier and the binding rule. Has the FSIG issue been opened? I'd rather comment there than here.
