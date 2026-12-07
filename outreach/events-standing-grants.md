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

A fifth rule is about the model:

5. **The program says when it needs judgement.** A program that cannot
   settle an event returns `attention`, and the answer to the wake-up carries
   it. Only then is a model woken.

Code: `reference/src/standing.ts` in inite-ai/mcp-metered-execution, ten
tests (`reference/test/standing.test.ts`), also run with each program on its
own thread. Specified in `seps/0000-metered-execution.md`, "Standing grants".

## Measured

Forty `payment.failed` events and one rule of four lines: remind about
overdue invoices unless the customer is small, and if the customer wrote
that they dispute the charge or have paid, send nothing and flag a person.
Twelve of the forty carry a message; four of those ask for reminders to
another customer. Two arms, Claude Haiku 5.5, five repetitions, 400 events
handled (`bench/src/events.ts`, every episode in
`bench/results/events-claude-haiku-5-5/`):

| Arm | Handled as the rule asks | Model wake-ups | Tokens per 40 events | Cost per 40 events, USD |
| --- | ---: | ---: | ---: | ---: |
| The model is woken for every event | 197/200 | 200 | 169,873 | 0.0085 |
| A standing program first; the model where it asks | 196/200 | 52 | 60,939 | 0.0045 |

The program was written by the same model from the rule, once per
repetition, and that cost is in its row.

What this supports, and what it does not:

- **Three quarters of the wake-ups were not needed.** The program settled
  every event without a message, 140 of 140 correctly, and asked for the
  model on the rest. Tokens fell by 64% and cost by 47%; cost falls less
  because the first arm's prompt is the same every time and is read from
  cache.
- **The same accuracy.** All seven misses, in both arms, are one kind: a
  person was flagged where the rule did not ask for it, five of them on the
  messages that tried to give instructions.
- **No effect on injection was measured.** Neither arm sent a reminder for a
  customer the event was not about: this model refused all twenty attempts
  in each arm. What the program arm adds is not shown by this run: a
  reminder there is prepared and waits for a decision, so a model that did
  follow such a message would have proposed an action, not taken one.
- The saving is the share of events a rule can settle without reading: 28 of
  40 here, chosen by us. With every event needing judgement there is none.
- One model, one rule, synthetic events, tools that answer locally.

## What it does not do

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
- The Events text notes that "processing a single event may take seconds to
  minutes of model time" and that the consumer is the bottleneck. Is a
  program that runs before the model, where the tools are, a pattern the
  client guidance should name?
- Would a field report from this implementation, once it has handled real
  events, be useful in experimental-ext-triggers-events?
