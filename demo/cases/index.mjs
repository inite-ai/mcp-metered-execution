import { windowCase } from './window.mjs';
import { workers } from './workers.mjs';
import { held } from './held.mjs';
import { problemDetails } from './problem.mjs';
import { coverageCase } from './scope.mjs';
import { repriced } from './repriced.mjs';
import { deadlineModel } from '../model.mjs';
import { execution } from './execution.mjs';
import { restartSeller } from './restart.mjs';
import { recovery } from './recovery.mjs';
import { pricing } from './pricing.mjs';
import { createRig } from '../billing.mjs';

/** @param {import('./evidence.mjs').Scenario} scenario */
function isolated({ name, expected, options, run }) {
  return {
    name,
    source: /** @type {const} */ ('Billing'),
    expected,
    async run(root) {
      const rig = await createRig(root, options);
      try {
        return await run(rig);
      } finally {
        await rig.ledger.close();
      }
    },
  };
}

const restart = {
  name: 'Seller restart',
  source: /** @type {const} */ ('Billing'),
  expected: 'Recover the original result after a server restart.',
  run: restartSeller,
};
export const extra = [
  ...pricing.map(isolated),
  ...recovery.map(isolated),
  restart,
  ...execution.map(isolated),
  {
    name: 'Optional quote deadline',
    source: /** @type {const} */ ('Model'),
    expected: 'A signed quote can expire before its payment.',
    run: deadlineModel,
  },
  { ...isolated(repriced), alias: '9d' },
  {
    name: 'When is none final?',
    source: /** @type {const} */ ('Model'),
    alias: 'scope',
    expected: 'A complete search alone cannot rule out late writes.',
    run: coverageCase,
  },
  { ...isolated(problemDetails), alias: '9457' },
  { ...isolated(held), alias: 'held' },
  ...workers.map(([alias, scenario]) => ({ ...isolated(scenario), alias })),
  {
    name: 'Interrupted history read',
    source: /** @type {const} */ ('Model'),
    alias: 'window',
    expected: 'Both partial and complete misses hold payment.',
    run: windowCase,
  },
];
