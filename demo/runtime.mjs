// Billing and its TypeScript loader live in demo/node_modules only. The
// console and the Base check use built-in Node modules and start offline.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
const modules = join(dir, 'node_modules');
const billing = join(modules, 'inite-billing-service');
const marker = join(modules, '.paid-harness');
const generation = join(modules, '.prisma/client/default.js');

export function prepareBilling() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw Error('Billing requires Node.js 22 or newer.');
  const digest = createHash('sha256')
    .update(readFileSync(join(dir, 'package-lock.json')))
    .digest('hex');
  if (
    existsSync(marker) &&
    readFileSync(marker, 'utf8') === digest &&
    existsSync(generation) &&
    existsSync(join(billing, 'scripts/paid-call-demo.ts'))
  )
    return billing;

  const run = (program, args) =>
    execFileSync(program, args, {
      cwd: dir,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, CHECKPOINT_DISABLE: '1' },
    });
  console.error('  Preparing Billing locally for the first run…');
  const args = [
    'ci',
    '--prefix',
    dir,
    '--ignore-scripts',
    '--prefer-offline',
    '--no-fund',
    '--no-audit',
    '--loglevel=error',
  ];
  if (process.env.npm_execpath) run(process.execPath, [process.env.npm_execpath, ...args]);
  else run('npm', args);
  run(process.execPath, [
    join(modules, 'prisma/build/index.js'),
    'generate',
    '--no-engine',
    '--schema',
    join(billing, 'prisma/schema.prisma'),
  ]);
  if (!existsSync(generation)) throw Error('Billing client generation failed.');
  writeFileSync(marker, digest);
  return billing;
}
