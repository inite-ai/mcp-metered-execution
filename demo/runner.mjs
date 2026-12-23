// One worker per run. Billing's local demo owns process-level stores.
import { createRig } from './billing.mjs';
import { runTrace } from './purchase-flow.mjs';
import { traceVersion, validateTrace, incompatible } from './timeline.mjs';
import { prepareBilling } from './runtime.mjs';

async function trace(root, node = undefined) {
  // Only an opaque session reference can cross this boundary.
  const subject = process.argv[3] || undefined;
  if (subject && !/^[0-9a-f]{12}$/.test(subject)) throw Error('Invalid agent reference');
  const rig = await createRig(root, { node, subject });
  /** @type {import('./trace.mjs').Step[]} */
  const steps = [];
  const bundle = await runTrace(rig, step => {
    steps.push(step);
  });
  if (node) {
    const confirmation = await node.confirm(rig.tx);
    for (const step of steps) {
      Object.assign(step, { fork: true });
      if (step.name === 'settle') Object.assign(step, { confirmation });
    }
  }
  return validateTrace({ version: traceVersion, steps, bundle });
}

async function run(job) {
  if (job === 'demo' || job === 'fork') {
    if (process.argv[4] !== traceVersion) throw Error(incompatible);
    const root = prepareBilling();
    if (job === 'demo') return trace(root);
    const { withFork } = await import('./fork.mjs');
    return withFork(node => trace(root, node));
  }
  const id = Number(job);
  const { cases, extraCase } = await import('./scenarios.mjs');
  if (cases[id - 1]?.[1] !== 'Billing') throw Error('Unknown worker job');
  const scenario = extraCase(id);
  if (scenario) return scenario.run(prepareBilling());
  const { billingCase } = await import('./billing-cases.mjs');
  return billingCase(prepareBilling(), id);
}

if (process.send) {
  try {
    process.send({ value: await run(process.argv[2]) });
  } catch (error) {
    // Avoid serializing assertion diffs that may contain payment material.
    const message =
      error.code === 'ERR_ASSERTION'
        ? String(error.message).split('\n')[0]
        : error.shortMessage || error.message;
    process.send({
      error: String(message)
        .replace(/\p{Cc}/gu, ' ')
        .slice(0, 260),
    });
  }
}
