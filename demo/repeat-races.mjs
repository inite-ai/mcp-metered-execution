// An opt-in stress run. Each iteration creates a disposable seller, wallet,
// invoice process and directory. The workers race only within one iteration.
import { extraCase, scenarioNumber } from './scenarios.mjs';
import { prepareBilling } from './runtime.mjs';
const root = prepareBilling();
for (const [alias, expected] of Object.entries({ stale: 2, race: 1, eight: 1 })) {
  const scenario = extraCase(Number(scenarioNumber(alias)));
  const transfers = [];
  for (let i = 0; i < 100; i++) {
    const row = await scenario.run(root);
    if (!('mined' in row) || row.mined !== expected) throw Error('Unexpected transfer count for ' + alias);
    transfers.push(row.mined);
  }
  console.log(JSON.stringify({ alias, races: transfers.length, transfers }));
}
