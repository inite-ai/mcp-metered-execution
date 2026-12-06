# One object for "may this exact call happen": prepared calls

A note for discussion, not a proposal for the spec. Prepared with AI assistance
(Claude); the two implementations it rests on are ours and are linked below.

## The observation

Several groups in MCP are each binding something to one exact tool call, each
with its own mechanism:

| Where | What is bound to the exact call |
| --- | --- |
| Financial Services IG, issue 22 | a payment, through `termsHash` over `terms` |
| Financial Services IG, issue 20 | a retry after a lost response, through an operation key and an outcome lookup |
| Financial Services IG, issue 13 | what a person saw when approving, to what then runs |
| SEP-2322, `requestState` | a paused request: "a digest of its salient parameters", a lifetime, single use |
| SEP-2848 | an out-of-band approval of a denied call |
| Code mode in shipped products | an approval to a script's hash, a tool and its arguments |

All of them have the same four steps. Before anything runs, the server states
the exact call: the tool, a hash of the arguments, and whatever makes it
consequential (a price, an effect, a deadline). Somebody decides on that
statement: a person, a policy, a wallet. The decision comes back as the hash.
The server makes the call once and names the hash in what it returns.

We arrived at it twice without noticing it was one thing.

- A billing gateway that charges for tool calls. Its refusal states `terms`
  with a hash; the payment is made under that hash; a paid key is single use;
  a caller that lost the answer gets the kept answer back, not a second
  charge. (inite-ai/inite-billing-service, `src/mcp/paid-calls.ts`.)
- A server whose write tools need a person's confirmation. It answers a write
  with a prepared request: a summary of the action and a nonce, consumed with
  the confirmation. A flag that approves a tool for a whole program cannot
  replace it, so that server offered programs read tools only.

One came from money and the other from approvals. The objects have the same
members.

## The shape

A prepared call:

```json
{
  "terms": {
    "tool": "send_reminder",
    "argumentsHash": "sha256:…",
    "amount": "0.004",
    "currency": "USD",
    "validUntil": "2026-12-17T16:00:00Z"
  },
  "hashAlg": "sha-256-jcs",
  "hash": "…"
}
```

- `terms` has only string members; the hash is SHA-256 over their RFC 8785
  form. This is issue 22's `terms` and `termsHash` unchanged; the four test
  vectors there apply as they are.
- A price is optional. Without one this is an approval; with one, a payment.
  A human-readable summary written by the server would be one more member,
  and then what a person approved is inside the hash (issue 13).
- Committing names the hash. The server makes the call once; a repeat runs
  nothing and answers what the first did (issue 20's lookup, without a second
  method).
- The receipt names the hash.

It needs no new transport. On `tools/call` it fits `input_required` as the
spec has it today: the prepared call is the input request, the hash rides in
`requestState`, whose rules already ask for a digest, a lifetime and single
use.

## What it buys in code mode

A server that runs an agent-written program can let it write without a blanket
approval. The program reads what it needs and prepares its writes; none of
them happens. The receipt lists them, whole. The host shows one list of exact
actions and commits the ones that were agreed.

Built in the reference implementation of `ai.inite/metered-execution`
(`reference/src/prepared.ts`, eight tests): `tools.prepare` inside the
program, `prepared` in the receipt, `execution/commit`. The same is offered as
three ordinary tools for clients that cannot declare an extension.

Measured on three tasks that send reminders (Haiku 5.5, 108 episodes,
`bench/README.md`): with direct calls a person is asked 17.7 times per task,
with a program once, for the whole list of exact calls; all 27 program
episodes sent exactly the expected reminders; cost is about half. Model round
trips barely differ (3.7 against 3.1), because a model sends many writes in
one turn. The gain is in decisions, not in turns.

## Soft run, then commit

A program that composes writes makes an operation the server never defined,
and the server's invariants hold inside one call. The answer is the one a
blockchain wallet uses: simulate, show, sign, execute, and refuse if the
state moved.

- Where a tool can be simulated, preparing a call runs it without its effect.
  The program gets the result and can go on from it; a call that would fail
  is never recorded.
- The prepared call carries the simulated result and a `basis`, a version of
  the state it rests on, inside `terms`. The hash covers it: what is approved
  is this call on that state.
- A commit is refused as `stale` if the basis has changed. A list is checked
  whole before any of it is applied, under one hash for the list.

Built and tested in the same reference implementation (seven tests).

The same shape runs on a real ledger, without the sandbox. INITE Billing's MCP
server has two tools for charging credits (inite-ai/inite-billing-service,
`src/mcp/prepared-charges.ts`, pull request 339, behind a flag that is off by
default):

- `prepare_charges` runs a list of charges inside a Postgres transaction and
  rolls it back, so the simulation is the real code path and not a model of
  it. It returns one hash over the charges and the state of the balances.
- `commit_charges` takes the same charges and the hash. In one transaction,
  behind row locks on every balance involved, it recomputes the hash; a
  balance that moved makes the list stale and nothing is charged; a charge
  that fails undoes the ones before it; a repeat charges nothing.

Nothing is stored between the two calls: the hash proves that the charges
and the balances are the ones that were tried. Tested against Postgres,
including the same list committed eight times at once (charged once) and
lists over the same customers in opposite orders (no deadlock).

## What is not solved

- All-or-nothing holds only as far as the server's own transaction reaches.
  A server that has one commits the list inside it (built, six tests, and the
  server says `"commit": "atomic"`); an effect outside it, such as a message
  already sent, is not undone and has to wait in an outbox.
- A tool that cannot be simulated is prepared blind.
- The summary a person reads is not yet inside the hash in our code.
- Whether the yes came from a person is outside this: an accepted input
  proves that a client sent it.
- `input_required` is not allowed on extension methods, so inside our
  extension committing is a method of its own, not a continued request.

## What I would ask the groups

Is it worth writing the shared part down once (the members of `terms`, the
hash, single use, the hash in the receipt) so that payments, approvals and
retries stop defining it three times?
