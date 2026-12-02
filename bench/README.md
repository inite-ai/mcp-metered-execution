# Evaluation

Does handing the server a program beat calling its tools one by one, and does
it beat loading tool definitions on demand? Measured on 2026-12-02 with
Claude Opus 5.5 and Claude Haiku 5.5, 144 episodes each.

## Result

Mean per task, all twelve tasks, three repetitions each. Full tables:
[`results/claude-opus-5-5.md`](results/claude-opus-5-5.md),
[`results/claude-haiku-5-5.md`](results/claude-haiku-5-5.md).

**Claude Opus 5.5** (effort `medium`)

| Arm     | Correct | Model round trips | First prompt, tokens | Tokens processed | Cost, USD | Model time, s |
| ------- | ------: | ----------------: | -------------------: | ---------------: | --------: | ------------: |
| direct  |   35/36 |               3.9 |               10,003 |           58,014 |    0.0893 |          16.6 |
| search  |   34/36 |               3.8 |                2,857 |           27,808 |    0.0789 |          18.1 |
| program |   36/36 |               2.0 |                4,035 |            8,869 |    0.0157 |           4.1 |
| hybrid  |   36/36 |               2.3 |                3,604 |            8,343 |    0.0207 |           6.6 |

**Claude Haiku 5.5** (effort `medium`)

| Arm     | Correct | Model round trips | First prompt, tokens | Tokens processed | Cost, USD | Model time, s |
| ------- | ------: | ----------------: | -------------------: | ---------------: | --------: | ------------: |
| direct  |   35/36 |               3.3 |               10,003 |           46,504 |    0.0028 |           9.9 |
| search  |   36/36 |               3.3 |                3,420 |           23,293 |    0.0025 |          11.4 |
| program |   36/36 |               2.0 |                4,035 |            9,737 |    0.0006 |           3.3 |
| hybrid  |   36/36 |               2.3 |                4,064 |            9,859 |    0.0007 |           4.6 |

What the numbers support:

- **Against tool search, on tasks that need many calls, a program cost about a
  sixth and took about a fifth of the model time** (Opus, the eight fan-out
  tasks: $0.114 and 25.4 s with search, $0.018 and 4.6 s with a program).
  Tool search removes the definitions from the prompt; it does not remove the
  tool results, and those are what a fan-out task pays for.
- **On single lookups a program is not better.** Three lookup tasks, Opus:
  search $0.008, program $0.011, both two round trips. A program replaces
  round trips, and a lookup has none to replace.
- **Given the choice, the model chose correctly.** In the hybrid arm it ran a
  program in 27 of 36 episodes on Opus and 23 of 36 on Haiku, never for a
  lookup.
- **Every wrong answer came from an arm where the model did the arithmetic
  itself**: four of 288 episodes, all in `direct` or `search`, all on tasks
  that total or rank dozens of results. With this few episodes the difference
  in accuracy is an observation, not a measured effect.
- No program hit a limit. The budget, set by the harness and not by the model,
  was 300 tool calls, 20 s, 16 KiB of output.

## What was compared

The same six read-only tools over the same data, among forty unrelated tools,
reached in four ways:

| Arm     | What the model has                                                                    |
| ------- | ------------------------------------------------------------------------------------- |
| direct  | All 46 definitions in context. One model round trip per batch of calls.               |
| search  | Anthropic's BM25 tool search; definitions load on demand. Then direct calls.          |
| program | One tool that runs a program through the reference executor. Its description lists the 46 tools as one-line signatures. |
| hybrid  | Tool search, direct calls and the program tool together.                              |

`search` is the baseline that matters. `direct` is there because it is what
most clients do today.

The twelve tasks ([`src/tasks.ts`](src/tasks.ts)) are of three kinds: three
lookups that need one call, eight fan-out tasks that need between 5 and 125,
and one that needs the model to read free text, which a program cannot do for
it. Each answer is computed from the data and compared field by field.

The data ([`src/data.ts`](src/data.ts)) is synthetic and seeded: 120
customers, their invoices and tickets. Nothing in it can be answered from
memory, and every episode sees the same world.

## How to read it, and what it does not show

- **Tools here answer in microseconds.** Against a real server every call
  inside a program still costs its latency, and every direct call costs it
  too; the arms would move apart or together depending on whether the client
  or the server is closer to the data. Model time is the only time reported.
- **Prompt caching was on in every arm**, and between 61% and 86% of input
  tokens were cache reads. Without it the direct arms cost several times more
  and the gap is wider. Cost uses list prices on the date of the run; the
  cache-read price used for Haiku 5.5 is a tenth of its input price.
- **Twelve tasks, three repetitions, two models from one vendor, one
  language.** Standard deviations are in the full tables and are large for the
  direct arms because the tasks differ in size, not because runs differ.
- **The program arm is the reference executor called in-process**, not
  `execution/run` over a transport. The transport is tested separately in
  `reference/test/protocol.test.ts`.
- **Writes are not exercised.** Every tool is read-only, so nothing here
  measures the grant or the effects part of the receipt.
- A model that writes a wrong program gets a wrong answer with no intermediate
  result in its context to notice it by. It did not happen in these runs.
- After the first full pass one task (`t09`) was found to rest on a defect in
  the generated data: some payments were dated after the day the model is told
  it is, and the model left them out. The generator was fixed, a test added,
  and that task rerun in all arms. Episode files of the other tasks predate
  the fix; none of their answers depends on a payment date.

## Run it

```sh
npm install
npm test                                   # the harness, on known-good and known-bad answers
ANTHROPIC_API_KEY=... npm run bench -- --model claude-opus-5-5 --reps 3
npm run report -- results/claude-opus-5-5
```

`results/<model>/` holds one file per episode with the whole conversation,
every program the model wrote, token usage per request, and the expected
answer. A rerun skips episodes that are already there.

The full run above cost $7.37 on Opus 5.5 and $0.24 on Haiku 5.5.
