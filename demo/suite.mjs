import { prepareBilling } from './runtime.mjs';
import { scenarioIds, suite } from './scenarios.mjs';
const selection = process.argv.slice(2).join(' ') || 'all';
if (scenarioIds(selection).includes(13)) prepareBilling();
const results = await suite(selection);
console.log(JSON.stringify({ ok: results.every(row => row.ok), results }, null, 2));
if (results.some(row => !row.ok)) process.exitCode = 1;
