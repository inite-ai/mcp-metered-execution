#!/usr/bin/env node
import { timeline } from './timeline.mjs';
import { saveBundle } from './purchase.mjs';
import { prepareBilling } from './runtime.mjs';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { evidence } from './evidence.mjs';
import { stepRenderer } from './screens.mjs';

const usage = `Paid MCP calls  ·  Node 22+

  npm start                      Interactive command console
  node demo/paid.mjs demo [--auto] [--billing DIR] [--save FILE] [--json]
  node demo/paid.mjs check [--json]

  demo     Buy one tool call locally, recover it and verify the receipt.
           Enter advances, b goes back, q stops. No live payments.
  check    Verify the saved Base bundle and negative controls offline (default).

  --billing DIR  Use a trusted local Billing checkout instead of the pinned package
  --save FILE    Write the recovered local bundle to a new file
  --auto         Print the full trace without pausing (automatic when piped)
  --json         Emit one machine-readable report without pauses`;

const { stdin, stdout } = process;
/** @type {import('./trace.mjs').Step[]} */
const steps = [];
let json = false;
async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      auto: { type: 'boolean' },
      json: { type: 'boolean' },
      billing: { type: 'string' },
      save: { type: 'string' },
    },
  });
  json = values.json;
  if (values.help) return console.log(usage);
  const command = positionals[0] ?? 'check';
  if (positionals.length > 1 || !['demo', 'check'].includes(command)) throw Error(usage);
  const demo = command === 'demo';
  if (!demo && (values.billing !== undefined || values.save !== undefined)) {
    throw Error('--billing and --save require demo');
  }
  const interact = demo && !values.auto && !json && stdin.isTTY && stdout.isTTY;
  const color = stdout.isTTY && process.env.NO_COLOR === undefined && process.env.TERM !== 'dumb';
  const total = demo ? timeline.length : 1;
  const reader = interact ? createInterface({ input: stdin, output: stdout }) : null;
  const stop = Symbol('stop');
  /** @param {import('./trace.mjs').Step} observed */
  async function show(observed) {
    steps.push(observed);
    if (json) return;
    let index = steps.length - 1;
    while (index < steps.length) {
      const step = steps[index];
      if (interact && process.env.TERM !== 'dumb') stdout.write('\x1b[2J\x1b[H');
      else console.log();
      const renderStep = stepRenderer({ width: Math.min(stdout.columns || 96, 100), color });
      console.log(renderStep(step, [index + 1, total]));
      if (!reader || index + 1 === total) return;
      const answer = (await reader.question('\n  Enter  next    b  back    q  quit  › '))
        .trim()
        .toLowerCase();
      if (answer === 'q') throw stop;
      index = answer === 'b' ? Math.max(0, index - 1) : index + 1;
    }
  }
  try {
    let bundle;
    if (demo) {
      const { runBilling } = await import('./purchase-flow.mjs');
      const root = values.billing ?? prepareBilling();
      bundle = await runBilling(root, show);
    } else await show({ name: 'base', ...(await evidence()) });
    if (values.save) saveBundle(values.save, bundle);
    if (json) console.log(JSON.stringify({ ok: true, command, steps, saved: values.save }));
    else {
      console.log(
        '\n  PASS  ·  ' +
          (demo
            ? 'One tool run, one simulated payment. Recovered receipt verified.'
            : 'Base snapshot verified.'),
      );
      if (values.save) console.log('  Recovered bundle saved to ' + values.save);
    }
  } catch (error) {
    if (error !== stop) throw error;
    console.log('  Stopped before completion.');
    process.exitCode = 130;
  } finally {
    reader?.close();
  }
}

main().catch(error => {
  const message = error.message || String(error);
  if (json) console.log(JSON.stringify({ ok: false, steps, error: message }));
  else console.error('FAIL  ' + message);
  process.exitCode = 1;
});
