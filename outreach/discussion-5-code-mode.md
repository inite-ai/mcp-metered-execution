<!-- Post as a comment on https://github.com/modelcontextprotocol/progressive-disclosure-wg/discussions/5 -->

**Code mode on the server side: what the server needs to know afterwards**

Disclosure: the draft and code linked here were prepared with AI assistance (Claude), and I reviewed and ran all of it.

The examples above run the script on the client or at the model provider. We tried the other placement: the MCP server runs the program, next to the tools. Two servers do this today, and I'd like to offer what we measured and what did not fit.

**What we built.** An unofficial extension under SEP-2133, `ai.inite/metered-execution`: two methods, `execution/run` and `execution/get`. The request carries the program, a *grant* (which tools, how many calls, which effect classes) and a *budget* (wall time, tool calls, output bytes, memory, cost). The result carries the output and a *receipt*: every nested call with its outcome, and usage against each limit. Draft, implementations in TypeScript and Python (each tested against the other) and eval harness: https://github.com/inite-ai/mcp-metered-execution

**Why on the server.** Only the server can say what was dispatched and what it cost. Each nested call can pass the same authorization, spend check and audit as a direct `tools/call`. Tool results never cross the wire unless the program returns them.

**Two deployments, one scripted task each** (a list, then one read per item; 11 calls; no model in the loop, three repetitions):

| Server | | round trips | chars into context | wall time, median |
| --- | --- | ---: | ---: | ---: |
| A: public catalogue, no sign-in, hand-rolled JSON-RPC, 2026-07-28 | direct | 11 | 10,054 | 31.0 s |
| | program | 1 | 1,851 | 1.5 s |
| B: signed-in callers with roles, audit row per call, priced tools, TypeScript SDK 1.32.1, 2025-11-25 | direct | 11 | 34,424 | 5.2 s |
| | program | 1 | 2,645 | 1.7 s |

Server A's direct time includes the door pacing one address; read the context column there, not the time.

**With a model** (12 tasks, 6 read-only tools among 40 unrelated ones, 3 repetitions, Claude Opus 5.5, mean per task):

| Arm | Correct | Round trips | Tokens processed | Cost, USD |
| --- | ---: | ---: | ---: | ---: |
| all definitions in context | 35/36 | 3.9 | 58,014 | 0.0893 |
| tool search, then direct calls | 34/36 | 3.8 | 27,808 | 0.0789 |
| program | 36/36 | 2.0 | 8,869 | 0.0157 |
| search + direct + program | 36/36 | 2.3 | 8,343 | 0.0207 |

On tasks needing 5 to 125 calls a program cost about a sixth of the search arm. On single lookups it was no better. Limits of this run: tools answered locally, prompt caching was on, every tool was read-only, and twelve tasks on two models from one vendor is a small sample.

**What did not fit, and where I'd value the group's view:**

1. **Approval.** The draft lets a host mark a tool `approved` in the grant, because an extension method cannot return `input_required` today. Server B binds a confirmation to one prepared request (a nonce shown with the action's summary). A flag covering a tool for a whole program cannot replace that, so B offers programs read tools only. Is pausing an execution for input something this group wants to take to Transports / Tasks, or is "read-only until then" the honest answer?
2. **Effect classes.** We derive `read` / `write` / `destructive` from the core annotations. Should this wait for the Tool Annotations IG's vocabulary?
3. **Cost.** A fixed maximum price per tool was not enough: prices depend on arguments, and one read could buy data upstream outside its stated price. Is cost in scope here at all, or does it belong with the Agents / Financial Services IGs?
4. **Shape.** Two methods, or a tool facade (`run_program`)? We chose methods so that the host, not the model, writes the grant and budget.

If it is useful I can write this up for `docs/experimental-findings.md` and show a live call at a Monday meeting.
