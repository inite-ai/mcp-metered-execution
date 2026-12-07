# What may an event start? A standing grant

A note for the Tasks and Events Working Group. Not a proposal for the spec.
Prepared with AI assistance (Claude); the implementation it rests on is ours
and is linked below.

## The gap

The Events extension (SEP-3415) delivers an event to a client. On what happens
next it is deliberate:

- "This extension does not prescribe it. It is an application-level concern."
- "Receipt of an event does NOT constitute authorization to act."
- "Event payloads MUST be treated with the same caution as tool results."
- "Clients SHOULD support policy evaluation between event receipt and action
  execution." No policy is defined.

So an event arrives while nobody is there, its content was written by a
stranger, and every client decides alone what it may set off, how often, and
for how much money. The abstract's own use case is an agent that reacts
"without the user being present".

## One answer, built

The one moment somebody is there to decide is when the subscription is made.
We write that decision down as an object with a hash and call it a standing
grant. It is an addition to `ai.inite/metered-execution`, an unofficial
extension in which a server runs a small program next to its tools under a
grant and a budget, and returns a receipt.

```json
{
  "standingId": "sub-payment-failed",
  "program": "export default async ({ tools, input }) => { … }",
  "grant": { "tools": { "list_invoices": {}, "send_reminder": { "prepare": true } } },
  "budget": { "toolCalls": 10 },
  "window": { "ms": 86400000, "runs": 20, "cost": { "amount": "0.50", "currency": "USD" } }
}
```

Four rules, each a test in the reference implementation:

1. **An event can read and cannot write.** A standing grant is refused if
   anything in it could apply an effect. A tool that changes something can
   only be prepared: the exact call goes into the receipt under a hash, and
   happens when somebody commits that hash. A sentence in an event's payload
   cannot become an action, because there is no path from an event to an
   effect that does not pass a decision.
2. **An event runs once.** Delivery is at least once. The same `eventId`
   again starts nothing and answers what the first delivery did. Two that
   arrive together start one run. SEP-3415 asks clients to tolerate
   duplicates; it does not say what tolerating means for a side effect.
3. **A flood stops at a window.** At most so many runs and so much money per
   window of time. Each run's cost limit is cut to what the window has left,
   counting runs still in flight, so the window cannot be overspent.
4. **The wake-up names the hash.** What was agreed to is the program, the
   grant, the budget and the window, under one SHA-256 over RFC 8785 text. A
   wake-up under another hash is refused.

The event is the program's input and nothing else. On this path it never
reaches a model, which is one way to meet "sanitize or sandbox event payloads
before presenting them to an LLM": a program reads the payload, and decides
with the server's own tools whether anything is worth a person's or a model's
attention.

Code: `reference/src/standing.ts` in inite-ai/mcp-metered-execution, nine
tests (`reference/test/standing.test.ts`), also run with each program on its
own thread. Specified in `seps/0000-metered-execution.md`, "Standing grants".

## What it does not do

- It does not wake a model. A standing program that finds an event needs one
  has no way to ask yet. That is the next thing to build, and to measure:
  waking a model for every event against a program that filters first.
- It does not schedule. A timer is not an event here.
- Prepared calls live as long as the server keeps the execution. For
  decisions a person makes hours later that is too short in our
  implementation.
- It has not been read against SEP-2495 (event-driven tool invocation).
- One implementation, TypeScript. No client has used it with real events.

## What I would ask the group

- Is "what an event may start" something the group wants written down once,
  as the Events extension did for delivery? Or is it meant to stay with each
  client?
- If a client's answer to open question 1 is "trigger a new agent turn",
  should the Events guidance say that the turn starts with no more authority
  than a read, and that effects wait for a decision?
- Would a field report from this implementation, once it has handled real
  events, be useful in experimental-ext-triggers-events?
