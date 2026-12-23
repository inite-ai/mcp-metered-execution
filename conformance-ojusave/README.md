# FSIG #20 draft client-safety contract, run against the demo host

Runner: https://github.com/ojusave/mcp-call-outcome, directory `conformance/`,
revision `b211a55cef8ab185355b21fbb6d5a93ff0674cc2` (contract
`fsig-20-client-safety-draft-v1`). Host under test: `../demo`, unchanged.
Settlement, the signer and the seller are the demo's local test doubles. No
network, no live payment.

## Run

Node 22+ and Python 3.11+. `../demo/node_modules` must already be prepared
(run any demo case once). A full run takes about five minutes.

```sh
git clone https://github.com/ojusave/mcp-call-outcome /tmp/mco
git -C /tmp/mco checkout b211a55cef8ab185355b21fbb6d5a93ff0674cc2
DEMO_EVIDENCE=$PWD/demo-evidence.jsonl python3 -I run.py /tmp/mco \
  --adapter demo_adapter:make_adapter --iterations 10 --out demo-results.json
python3 -I summarize.py demo-results.json demo-evidence.jsonl > demo-summary.json

# broken variant, must exit 1
python3 -I run.py /tmp/mco --adapter demo_adapter:make_broken_adapter \
  --iterations 2 --out broken.json
```

`run.py` only puts the runner and this directory on `sys.path` (needed with
`-I`) and calls the runner's own `main()`.

## Files

- `demo_adapter.py`: the runner's Adapter protocol. Forwards each call to one
  `node bridge.mjs` process per case. No logic of its own.
- `bridge.mjs`: holds one demo rig and calls the demo's code:
  `held-store.mjs` (`claim`, `readJob`, `readOutcome`, `allowContinuation`,
  `complete`), `cases/worker-host.mjs` (`exercise`, `sign`, `validateAnswer`),
  `held-client.mjs` as the worker processes, `cases/evidence.mjs` (`lookup`,
  `proof`), `billing.mjs` (`createRig`).
- `demo-results.json`: the runner's report, 10 iterations. Keys and receipts
  in it are truncated SHA-256 digests, not the raw values.
- `demo-evidence.jsonl`: one line per denied operation and per race.
- `demo-summary.json`: aggregates of the two files above, no identifiers.

## What was measured

22 of 22 cases pass; a second full run gave an identical summary.

- ATOMIC-2 and ATOMIC-8, 10 races each: 2 or 8 separate processes each read
  the instruction as `held` and report ready before the host sends `go`.
  Every race: one operation key, one signer call, one tool call, one
  confirmed transfer, spent 4, reserved 0. One worker asked to sign.
- AUTH-pending and AUTH-settled: agent B has a grant on the same funding
  wallet and is not in the instruction's `allowed` list. Claim, read and
  execute are each refused with `Instruction not delegated`; observed state
  is unchanged; the host sent 0 lookups to the seller; nothing was returned
  (no key, outcome or receipt). After an explicit continuation grant B gets
  the same key, no fresh claim, the original outcome, and no new signature,
  call or transfer.
- Seller side, separately: another buyer account asking about the same key
  got `unknown`, one lookup each, with no answer or receipt, both while
  pending and after settlement.

Where the counts come from: operation keys and reserved amounts from the
host journal on disk; signer calls from the counter inside the test wallet;
tool calls from the counter inside the seller's tool; transfers and spent
from the local settlement ledger; host lookups from a counter in the lookup
callback handed to `readOutcome`.

## Broken variant

`make_broken_adapter` starts `cases/stale-worker.mjs` as the workers, the
demo's own negative control that reserves without rechecking for an existing
claim. Result: 2 pass (authorization), 4 fail of 4 races, each with 2 keys,
2 signer calls, 2 transfers, spent 6. With 8 workers, 2 pay and 6 exit on the
budget check, since the cap of 6 leaves room for two.

## Not measured, or only read from code

- Interrupted send and reconciliation: this revision of the contract has no
  such case. The demo's own cases for it (`claim`, `signed`, `tool`,
  `settled`) were not run here.
- Enforcement layer and identity source are read from code, not observed by
  the runner: the check is `delegatedJob` in `held-store.mjs`, before any
  state is returned; the actor is an agent identifier supplied by the trusted
  test host, with no token verified at that point.
- Race workers all act as agent A, as in the runner's reference. Distinct
  agents racing is the demo's own `race` and `eight` cases, not this run.
- Agent B asking the seller directly with a known key was not tried. The
  seller probe used a different buyer account.
- K's 2 spent units are a seeded number in the journal, not a performed
  payment. Billing's own daily cap is set to the same cap but does not see it.
- The sign, call, complete sequence after a won claim is driven by
  `bridge.mjs` with the demo's helpers, the way `cases/workers.mjs` does it.
