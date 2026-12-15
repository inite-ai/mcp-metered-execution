// One process per client session. Only the first session receives input.
// Its durable checkpoint is the sole input to the replacement client.
import { readFileSync, writeFileSync } from 'node:fs';

const [file, mode] = process.argv.slice(2);
if (mode === 'save') writeFileSync(file, readFileSync(0), { mode: 0o600, flag: 'wx' });
const request = JSON.parse(readFileSync(file, 'utf8'));
process.stdout.write(JSON.stringify({ pid: process.pid, request }));
