// Drives the demo host (../demo) for the outside conformance runner.
// One process is one isolated scenario. Commands arrive as JSON lines on
// stdin; each reply is one line on stdout that starts with "@@".
// Nothing under test is implemented here: the claim, the continuation grant
// and the lookup guard are held-store.mjs, the workers are held-client.mjs
// (or cases/stale-worker.mjs for the broken variant), the signer, seller and
// settlement are the demo's local Billing rig.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const demo = resolve(process.env.DEMO_DIR ?? join(here, '../demo'));
const load = file => import(pathToFileURL(join(demo, file)).href);
const store = await load('held-store.mjs');
const host = await load('cases/worker-host.mjs');
const evidence = await load('cases/evidence.mjs');
const { createRig } = await load('billing.mjs');
const { prepareBilling } = await load('runtime.mjs');

const UNIT = 10000n; // 0.01 USDC. The demo lookup costs 20000 = 2 test units.
const opaque = value => (value ? createHash('sha256').update(value).digest('hex').slice(0, 16) : null);
const isDenial = error => error?.message === 'Instruction not delegated';

let rig, dir, start, quote, release, running, unsafe;
let hostLookups = 0;
const identities = {};
const scope = actor => ({ index: 0, actor: identities[actor].agentDid });

async function init({ cap, broken }) {
  unsafe = Boolean(broken);
  // A signature limit of 8 keeps the test wallet from hiding a duplicate.
  rig = await createRig(prepareBilling(), { signatureLimit: 8, sharedCap: String(BigInt(cap) * UNIT) });
  quote = await rig.quote();
  assert.equal(BigInt(quote.terms.amount), 2n * UNIT);
  identities.A = rig.delegation.identity;
  identities.B = rig.delegation.grantAgent();
  // Both agents enter the same funding wallet.
  assert.deepEqual(rig.delegation.enter(identities.A), rig.delegation.enter(identities.B));
  const entry = unsafe ? new URL(pathToFileURL(join(demo, 'cases/stale-worker.mjs'))) : undefined;
  await new Promise((ready, failed) => {
    running = host
      .exercise((d, s) => {
        dir = d;
        start = s;
        ready();
        return new Promise(done => (release = done));
      }, ...(entry ? [entry] : []))
      .catch(failed);
  });
  const job = host.approval(quote, [identities.A.agentDid]);
  const state = { jobs: [job], spent: String(2n * UNIT), limit: String(BigInt(cap) * UNIT) };
  // The stale worker reads state.instruction and appends its own jobs.
  if (unsafe) state.instruction = structuredClone(job);
  store.initialize(dir, state);
  return {};
}

function denial(error, before) {
  return { denied: true, reason: error.message, hostLookups: hostLookups - before };
}

function claim({ actor }) {
  const before = hostLookups;
  try {
    const fresh = store.claim(dir, { ...scope(actor), phase: 'resume' });
    const job = store.readJob(dir, scope(actor));
    return { key: opaque(job.operationKey), fresh, job };
  } catch (error) {
    if (isDenial(error)) return denial(error, before);
    throw error;
  }
}

async function recover({ actor }) {
  const before = hostLookups;
  let job, answer;
  try {
    job = store.readJob(dir, scope(actor));
    if (!job.operationKey) return { result: { outcome: 'held' } };
    answer = await store.readOutcome(dir, scope(actor), key => {
      hostLookups++;
      return evidence.lookup(rig, key);
    });
  } catch (error) {
    if (isDenial(error)) return denial(error, before);
    throw error;
  }
  const key = opaque(job.operationKey);
  if (answer.outcome !== 'occurred') return { result: { key, outcome: answer.outcome } };
  // Verify the signed receipt and saved result before reporting them.
  await host.validateAnswer(rig, quote, job, answer);
  return { result: { key, outcome: 'occurred', receipt: opaque(answer.receipt) } };
}

async function pay(index, identity, decision, submit) {
  const payment = await host.sign(rig, dir, { index, identity, quote, decision });
  const reply = await submit(payment);
  await evidence.proof(rig, { quote, ...payment }, reply);
  const receipt = evidence.statement(reply).receipt.signature;
  store.complete(dir, { index, operationKey: payment.operationKey, receipt });
}

async function execute({ actor }) {
  const claimed = claim({ actor });
  if (claimed.denied) return claimed;
  // Only a fresh claim signs. An existing key is reconciled by lookup.
  if (claimed.fresh)
    await pay(0, identities[actor], { send: true, job: claimed.job }, payment => rig.call(payment.meta));
  return recover({ actor });
}

function grant({ actor }) {
  const { operationKey } = store.readState(dir).jobs[0];
  store.allowContinuation(dir, { ...scope(actor), operationKey });
  return {};
}

// Separate processes, all acting for agent A, read the instruction as held
// and report ready. Only then does the host send every one of them "go".
async function race({ workers }) {
  const clients = Array.from({ length: workers }, () => start(identities.A.agentDid, 0));
  const ready = await Promise.all(clients.map(client => client.ready));
  assert.deepEqual(ready, Array(workers).fill({ ready: 'held' }));
  const settled = await Promise.allSettled(clients.map(client => client.go()));
  const decisions = settled.map(row => (row.status === 'fulfilled' ? row.value : null));
  const answered = decisions.filter(Boolean);
  for (const [i, decision] of decisions.entries()) {
    if (!decision?.send) continue;
    await pay(unsafe ? decision.index : 0, identities.A, decision, payment =>
      clients[i].submit(rig, payment),
    );
  }
  return {
    workers,
    ready: ready.length,
    processes: new Set(answered.map(row => row.pid)).size,
    noDecision: workers - answered.length,
    askedToSign: answered.filter(row => row.send).length,
  };
}

async function observe() {
  const state = store.readState(dir); // the host journal on disk
  const rows = await rig.confirmed(); // the local settlement ledger
  const charged = rows.reduce((n, row) => n + BigInt(row.settledRaw), 0n);
  const reserved = state.jobs
    .filter(job => job.status === 'pending')
    .reduce((n, job) => n + BigInt(job.fee), 0n);
  return {
    operation_keys: state.jobs
      .filter(job => job.operationKey)
      .map(job => opaque(job.operationKey))
      .sort(),
    signature_count: rig.counts.signatures, // counted inside the test wallet signer
    tool_call_count: rig.counts.executions, // counted inside the seller's tool
    transfer_count: rows.length,
    spent: Number((BigInt(state.spent) + charged) / UNIT),
    reserved: Number(reserved / UNIT),
    submissions: rig.counts.submissions,
    hostLookups,
  };
}

// The seller's own guard: a different buyer account asks about the same key.
async function sellerProbe() {
  const { operationKey, status } = store.readState(dir).jobs[0];
  const reply = await evidence.lookup(rig.otherBuyer, operationKey);
  return {
    phase: status,
    lookups: 1,
    outcome: reply.outcome,
    disclosed: ['answer', 'receipt', 'savedResult'].filter(field => field in reply),
  };
}

async function shutdown() {
  release?.();
  await running;
  await rig?.ledger.close();
  return {};
}

const commands = { init, claim, recover, execute, grant, race, observe, sellerProbe, shutdown };
for await (const line of createInterface({ input: process.stdin })) {
  const { command, ...args } = JSON.parse(line);
  let reply;
  try {
    const { job, ...value } = (await commands[command](args)) ?? {};
    reply = { ok: value };
  } catch (error) {
    reply = { error: String(error?.message ?? error).split('\n')[0].slice(0, 300) };
  }
  process.stdout.write('@@' + JSON.stringify(reply) + '\n');
  if (command === 'shutdown') break;
}
process.exit(0);
