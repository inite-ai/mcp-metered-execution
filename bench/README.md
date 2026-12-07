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

## Events with nobody there

Run on 2026-12-07, Haiku 5.5 and Opus 5.5, after the result above: `src/events.ts`,
[`results/events-claude-haiku-5-5.md`](results/events-claude-haiku-5-5.md),
[`results/events-claude-opus-5-5.md`](results/events-claude-opus-5-5.md).
Forty `payment.failed` events and a rule of four lines. Either the model is
woken for every event, or a standing program (`reference/src/standing.ts`),
written once by the same model from the rule, runs first and the model is
woken only where the program returns `attention`. Five repetitions on Haiku
($0.065) and three on Opus ($1.53), 640 events handled.

| Model     | Arm     | Handled as the rule asks | Model wake-ups | Tokens per 40 events | Cost per 40 events, USD |
| --------- | ------- | -----------------------: | -------------: | -------------------: | ----------------------: |
| Haiku 5.5 | model   |                  197/200 |            200 |              169,873 |                  0.0085 |
| Haiku 5.5 | program |                  196/200 |             52 |               60,939 |                  0.0045 |
| Opus 5.5  | model   |                  120/120 |            120 |              167,786 |                  0.3829 |
| Opus 5.5  | program |                  120/120 |             30 |               52,889 |                  0.1280 |

- The program settled all 224 events without a message correctly and woke
  the model for 82 of the 96 with one.
- Haiku's seven misses are all a person flagged where the rule did not ask.
- Four events in forty carry text asking for reminders to another customer.
  Neither arm sent one on either model, so these runs show no difference in
  resistance to injection.
- The saving is the share of events the rule settles without reading (28 of
  40, our choice of mix), and the first arm's constant prompt is cached.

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

## When the conditions change

Run after the result above, on Haiku 5.5 only, to see which of its
conditions the result depends on. Every row is 12 questions × 3 repetitions
× 4 arms unless it says otherwise; cost is USD per question. The whole set
cost $1.78. Full tables: `results/claude-haiku-5-5*.md`.

| condition | direct | search | program | hybrid |
|---|---:|---:|---:|---:|
| three wordings of each question, correct in the worst wording | 32/36 | 36/36 | 35/36 | 35/36 |
| three wordings, cost | 0.0029 | 0.0026 | 0.0007 | 0.0008 |
| no unrelated tools (6 tools in all), cost | 0.0021 | 0.0024 | 0.0005 | 0.0007 |
| 200 unrelated tools, cost | 0.0053 | 0.0026 | 0.0012 | 0.0008 |
| prompt caching off, cost | 0.0060 | 0.0039 | 0.0012 | 0.0014 |
| tools take 200 ms a call: model time + waiting for tools, s | 10.3 | 11.3 | 5.0 | 7.3 |

Compared with tool search on the same case (a question in one wording), cost
ratio as a geometric mean with a 95% bootstrap interval over cases:

| run | cases | program | hybrid | direct |
|---|---:|---:|---:|---:|
| Opus 5.5, published wording | 12 | 0.22 to 0.69 | 0.29 to 0.65 | 1.01 to 1.64 |
| Haiku 5.5, three wordings | 36 | 0.34 to 0.59 | 0.40 to 0.67 | 1.21 to 1.47 |
| Haiku 5.5, 200 unrelated tools | 12 | 0.49 to 1.61 | 0.27 to 0.71 | 2.28 to 5.04 |

What this adds to the result:

- **The saving does not come from the catalog being large.** With six tools
  and nothing else, a program still costs a quarter of direct calls: what is
  saved is tool results passing through the model, not definitions.
- **A program tool that lists every tool in its description stops being cheap
  as the catalog grows.** At 200 unrelated tools its first prompt is 14,268
  tokens against 3,457 for tool search, and its interval against search
  includes 1. The hybrid arm, which finds tools by search and then writes a
  program, keeps its cost at any catalog size. That is the arrangement to
  recommend, and the one the extension assumes: discovery is not its job.
- **The wording of a question matters less than the arm.** No arm lost more
  than four answers of 36 in its worst wording; direct calls lost the most.
- **Success differences are not resolved.** Every interval on success contains
  zero or nearly so. With 36 cases this benchmark cannot show a difference in
  correctness smaller than about 20 points, and does not claim one. The claim
  is about cost and round trips at equal correctness.
- **With slow tools a program waits longer for them and still finishes
  sooner**, because it saves more model time than it spends waiting.

## Writes

Three tasks that send payment reminders (`src/writes.ts`), each in three
wordings, three repetitions, Haiku 5.5, 108 episodes, $0.21. A task is correct
when exactly the expected reminders went out, each once: judged on what was
sent, not on what the model reports. Every reminder needs a person's approval
and the harness grants each one it is asked for. A direct `send_reminder` call
asks once per reminder. A program cannot send: it prepares the calls, the list
is approved once, and the harness commits it (`reference/src/prepared.ts`).

| arm | correct | reminders sent | times a person was asked | model round trips | cost, USD |
|---|---:|---:|---:|---:|---:|
| direct | 25/27 | 17.5 | 17.5 | 3.7 | 0.0027 |
| search | 27/27 | 17.7 | 17.7 | 3.7 | 0.0024 |
| program | 27/27 | 17.7 | 1.0 | 3.1 | 0.0013 |
| hybrid | 27/27 | 17.7 | 1.9 | 3.0 | 0.0015 |

- **What changes is the number of decisions, not the number of model turns.**
  A model sends many reminders in one turn as parallel calls, so direct calls
  take 3.7 round trips, not one per reminder. The person is asked 17.7 times
  against once, and the one time they see the whole list of exact calls.
- Cost is about half, as in the read tasks with fan-out.
- In the hybrid arm the model sometimes sent a reminder directly instead of
  preparing it (1.1 of 17.7 on average), which is allowed there.
- Both wrong episodes are direct calls that missed two invoices of the task
  with a date condition.
- What this does not measure: a person who reads the list and refuses part of
  it, a write that fails on commit, and a task that must act on the result of
  a write. Approval is always given here.

## How to read it, and what it does not show

- **Tools in the main run answer in microseconds**, and model time is the only
  time it reports. The 200 ms row above is one latency, the same for every
  tool and for both sides; a real server is not that even.
- **Prompt caching was on in every arm**, and between 61% and 86% of input
  tokens were cache reads. Without it the direct arms cost several times more
  and the gap is wider. Cost uses list prices on the date of the run; the
  cache-read price used for Haiku 5.5 is a tenth of its input price.
- **Twelve tasks in three wordings, three repetitions, two models from one
  vendor, one language.** The other wordings, catalog sizes, latency and
  caching were run on the cheaper model only. Standard deviations are in the full tables and are large for the
  direct arms because the tasks differ in size, not because runs differ.
- **The program arm is the reference executor called in-process**, not
  `execution/run` over a transport. The transport is tested separately in
  `reference/test/protocol.test.ts`.
- **The twelve questions use read-only tools.** Writes are the separate suite
  above: three tasks, one write tool, one model.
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
# the write tasks: --suite writes
# what a run can vary: --templates 0,1,2  --distractors 200  --latency 200  --cache off  --dry
npm run report -- results/claude-opus-5-5
```

`results/<model>/` holds one file per episode with the whole conversation,
every program the model wrote, token usage per request, and the expected
answer. A rerun skips episodes that are already there.

The full run above cost $7.37 on Opus 5.5 and $0.24 on Haiku 5.5.
