One question for code mode, with code behind it: **what does the computation between tool calls cost, and can the caller check it?**

A tool call has a price a server can state. A program does not: it may loop twice or two million times. Wall time is the obvious meter and no two runs agree on it.

We built the other kind in our reference server: a unit counted by the interpreter (QuickJS's interrupt counter). A loop of a million additions is 201 units on every run, in process, on a thread, and on two builds of the interpreter. A program that never ends stops at exactly its limit. A server may price the unit, and the receipt's cost is then call prices plus units times price.

Its limit: it counts jumps and calls, so work inside one built-in call is invisible to it. An exact count needs an interpreter built to count, as WebAssembly fuel does.

Should the unit be one this group names, so receipts from two servers compare, or stay each server's own?

Code and ten tests: [reference/test/steps.test.ts](https://github.com/inite-ai/mcp-metered-execution/blob/main/reference/test/steps.test.ts). Drafted with AI assistance (Claude); the code and the runs are ours.
