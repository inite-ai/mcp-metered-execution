// Executable models for the two proposed client-settled paths in the draft.
// They are not Billing endpoints and make no claim of MPP conformance.
import { createHash, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto';
import { invoiceBalance, purchaseRequest } from './invoices.mjs';
import assert from 'node:assert/strict';
import { lookupParams, outcomeMetadata, matchOperation, outcomeMethod } from './operation.mjs';
import { afterRestart } from './restart.mjs';
import { canonical, resultHash } from '../verify/paid-call.mjs';

// Provisional method and namespace from FSIG #20. The payment proof is
// simulated separately. No MPP SDK or live network is involved here.
const purchase = 'ai.inite/paid-calls';
function paidRequest({ operationKey, termsHash }) {
  const _meta = {
    ...structuredClone(outcomeMetadata),
    [purchase]: { operationKey, termsHash },
  };
  return { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { ...purchaseRequest, _meta } };
}

function query(id, operationKey) {
  return { jsonrpc: '2.0', id, method: outcomeMethod, params: lookupParams(operationKey) };
}

function model(interrupted) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const ledger = new Set();
  const records = new Map();
  let executions = 0;
  function run(request, credential) {
    // A one-use challenge is consumed before execution. The payment reference,
    // never the bearer credential, is retained for reconciliation.
    const reference = createHash('sha256').update(credential).digest('hex');
    if (ledger.has(reference)) throw Error('challenge_used');
    const { _meta, arguments: args } = request.params;
    const { operationKey, termsHash } = _meta[purchase];
    if (records.has(operationKey)) throw Error('operation_used');
    ledger.add(reference);
    const answer = interrupted ? undefined : invoiceBalance(args.invoiceId);
    if (answer) executions++;
    const receipt = {
      operationKey,
      termsHash,
      reference,
      ...(answer ? { outcome: 'executed', resultHash: resultHash(answer) } : { outcome: 'not_executed' }),
    };
    const signature = sign(null, Buffer.from(JSON.stringify(receipt)), privateKey).toString('base64url');
    const record = { receipt, signature, ...(answer ? { savedResult: answer } : {}) };
    records.set(operationKey, structuredClone(record));
    return record;
  }
  function lookup(caller, request) {
    if (caller.id !== 'buyer' || !caller.allowed) throw Error('forbidden');
    assert.equal(request.method, outcomeMethod);
    const record = records.get(request.params.operationKey);
    if (!record) return { outcome: 'unknown', action: 'reconcile' };
    const { receipt } = record;
    const copy = structuredClone(record);
    if (receipt.outcome === 'not_executed') return { ...copy, replayed: true };
    // Availability describes this lookup, outside the signed answer.
    return {
      ...copy,
      replayed: true,
      outcome: 'occurred',
      answer: copy.savedResult ? 'available' : 'unavailable',
    };
  }
  function check(record) {
    assert.ok(
      verify(
        null,
        Buffer.from(JSON.stringify(record.receipt)),
        publicKey,
        Buffer.from(record.signature, 'base64url'),
      ),
    );
    assert.equal(ledger.size, 1);
    assert.equal(executions, record.receipt.outcome === 'executed' ? 1 : 0);
  }
  return {
    run,
    lookup,
    check,
    discardResult(operationKey) {
      delete records.get(operationKey).savedResult;
    },
    get counts() {
      return { payments: ledger.size, executions };
    },
  };
}

export async function modelCase(id) {
  const store = model(id === 10);
  const caller = { id: 'buyer', allowed: true };
  const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
  const terms = {
    tool: purchaseRequest.name,
    argumentsHash: 'sha256:' + hash(purchaseRequest.arguments),
    amount: '20000',
    currency: 'USDC',
    payee: 'model-seller',
    termsId: randomUUID(),
  };
  // Only these two values cross the restart. The single-use proof stays
  // in the simulated transport and never appears in the trace or checkpoint.
  const request = { operationKey: randomUUID(), termsHash: hash(terms) };
  const initial = store.counts;
  let savedBy, duplicateReason;
  const originalCall = paidRequest(request);
  /** @type {ReturnType<typeof store.run>} */
  let dropped;
  const { recovered, lookupRequest, restoredBy } = await afterRestart(request, {
    send: async (saved, pid) => {
      savedBy = pid;
      const credential = randomUUID();
      assert.deepEqual(paidRequest(saved), originalCall);
      dropped = store.run(originalCall, credential);
      assert.throws(
        () => store.run(originalCall, credential),
        error => {
          if (!(error instanceof Error)) return false;
          duplicateReason = error.message;
          return duplicateReason === 'challenge_used';
        },
      );
      store.check(dropped);
    },
    recover: async (saved, pid) => {
      const lookupRequest = query(2, saved.operationKey);
      assert.deepEqual(saved, request);
      assert.deepEqual(Object.keys(saved).sort(), ['operationKey', 'termsHash']);
      for (const other of [
        { id: 'other', allowed: true },
        { id: 'buyer', allowed: false },
      ])
        assert.throws(() => store.lookup(other, lookupRequest), /forbidden/);
      assert.equal(store.lookup(caller, query(99, 'missing')).action, 'reconcile');
      const reply = store.lookup(caller, lookupRequest);
      store.check(reply);
      matchOperation(reply.receipt, saved);
      for (const key of ['termsHash', 'operationKey'])
        assert.throws(() => matchOperation(reply.receipt, { ...saved, [key]: randomUUID() }), /mismatch/);
      return { recovered: reply, lookupRequest, restoredBy: pid };
    },
  });
  if (id === 10) {
    assert.deepEqual(recovered, { ...dropped, replayed: true });
    assert.equal(recovered.receipt.outcome, 'not_executed');
    assert.ok(!('resultHash' in recovered.receipt) && !('savedResult' in recovered));
    return {
      observed: 'Signed not_executed. No result hash. Reconcile the paid call.',
      counts: store.counts,
    };
  }
  assert.deepEqual(recovered, { ...dropped, replayed: true, outcome: 'occurred', answer: 'available' });
  assert.ok('resultHash' in dropped.receipt);
  assert.equal(resultHash(recovered.savedResult), dropped.receipt.resultHash);

  const beforeEviction = store.counts;
  store.discardResult(request.operationKey);
  const lastRequest = query(3, request.operationKey);
  const expired = store.lookup(caller, lastRequest);
  store.check(expired);
  assert.deepEqual(expired, {
    outcome: 'occurred',
    answer: 'unavailable',
    replayed: true,
    receipt: dropped.receipt,
    signature: dropped.signature,
  });
  return {
    observed: 'Recovered by key. After eviction, occurred + answer unavailable. Same receipt.',
    recovery: {
      request,
      terms,
      initial,
      savedBy,
      restoredBy,
      originalCall,
      lookupRequest,
      lastRequest,
      duplicateReason,
      dropped,
      recovered,
      beforeEviction,
      expired,
      final: store.counts,
    },
    counts: store.counts,
  };
}

// FSIG #22 case 10c. This boundary is a proposal. Billing's current
// seller omits validUntil. The quote ends inclusively, EIP-3009 exclusively.
export function deadlineModel() {
  const last = 1_800_000_000;
  const cap = (paymentEnd, validUntil) =>
    validUntil === undefined ? paymentEnd : Math.min(paymentEnd, validUntil + 1);
  const ends = cap(last + 60, last);
  assert.equal(ends, last + 1);
  assert.ok(last < ends);
  assert.equal(last + 1 < ends, false);
  assert.equal(cap(last - 30, last), last - 30);
  assert.equal(cap(last + 60, undefined), last + 60);
  return {
    observed: 'A quote can shorten the wallet window, never extend it.',
    facts: [
      ['Quote cutoff', 'T = ' + last + ' · inclusive UTC second'],
      ['Payment cutoff', 'validBefore = ' + ends + ' · exclusive'],
      ['At T', 'Within the proposed window.'],
      ['At T + 1', 'Expired. Earlier wallet deadlines still win.'],
    ],
    action: 'Use the earlier deadline when validUntil is present.',
  };
}
