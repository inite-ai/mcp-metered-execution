import assert from 'node:assert/strict';
import { compareQuotes } from './quote-hashes.mjs';
import { probeTool } from './tool-probe.mjs';
import { probeNonce } from './nonce-probe.mjs';
import { testChanges } from './tamper.mjs';
import { recoverOperation } from './recovery.mjs';
import { receiptHash, verifyRecovery } from './verify-recovery.mjs';
import { resultHash, verify } from '../verify/paid-call.mjs';
import { createRig, resource } from './billing.mjs';
import { paid, captureMessage, discover } from './protocol.mjs';
import { perCallLimit } from './test-wallet.mjs';
import { purchaseRequest } from './invoices.mjs';
const { name: tool, arguments: args } = purchaseRequest;

/**
 * @typedef {Awaited<ReturnType<typeof createRig>>} Rig
 * @typedef {(step:import('./trace.mjs').Step)=>void|Promise<void>} Show
 * @typedef {Awaited<ReturnType<typeof requestOffer>>} Offer
 * @typedef {Awaited<ReturnType<typeof signOriginal>>} Authorization
 * @typedef {{execution:Awaited<ReturnType<typeof executeOnce>>,authorization:Authorization,show:Show}} PaidRun
 */

/** @param {Show} show */
export async function runBilling(root, show) {
  return runTrace(await createRig(root), show);
}

/** @param {Show} show */
export async function runTrace(rig, show) {
  try {
    return await presentPurchase(rig, show);
  } finally {
    await rig.ledger.close();
  }
}

/** @param {Show} show */
async function presentPurchase(rig, show) {
  const actor = await openSession(rig, show);
  const offer = await requestOffer(rig, show);
  const authorization = await signOriginal(rig, { actor, offer, show });
  await testAlteredCopy(rig, { authorization, show });
  const execution = await executeOnce(rig, { offer, authorization });
  const balance = await showExecution(rig, { execution, authorization, show });
  // Resolve the buyer's timeout before introducing any catalogue change.
  const { lookup } = execution;
  const context = { execution, authorization, balance };
  const recovered = await checkRecovery(rig, context, {
    request: lookup.query,
    result: lookup.reply.result.savedResult,
    wire: [
      ['Host → Seller · Billing get-outcome', lookup.query],
      ['Seller → Host · saved Billing result', lookup.reply],
    ],
  });
  await show({
    name: 'recover',
    ...recovered.step,
    observation: lookup.reply.result.observation,
    checkpoint: lookup.checkpoint,
    savedBy: lookup.savedBy,
    restoredBy: lookup.restoredBy,
  });

  await show(await probeNonce(rig, { authorization, balance }));

  await show(await probeTool(rig, { quote: offer, meta: authorization.meta }));

  // A separate replay tests whether the new catalogue can affect a completed purchase.
  const newPrice = await reprice(rig, { offer, show });
  const { repeated, reply } = await execution.host.retry();
  assert.deepEqual(repeated.params, execution.purchase.params);
  const replayed = await checkRecovery(rig, context, {
    request: repeated,
    result: reply.result,
    wire: [
      ['Host → Seller gateway · only id changed', captureMessage(repeated)],
      ['Seller gateway → Host · stored result', reply],
    ],
  });
  assert.notEqual(recovered.step.rpcId, replayed.step.rpcId);
  assert.deepEqual(replayed.bundle, recovered.bundle, 'Repricing changed the buyer evidence');
  await show({ name: 'replayAfterReprice', ...replayed.step, newPrice });

  const { bundle } = recovered;
  const proof = await verifyRecovery(bundle, {
    rpc: rig.localRpc,
    tx: rig.tx,
    balance: await rig.balance(),
    counts: rig.counts,
  });
  // Establish a valid baseline before checking any deliberately altered copies.
  await testChanges(bundle, { proof, show, newPrice });
  await show({ name: 'verify', ...proof });
  return bundle;
}

/** @param {Rig} rig @param {Show} show */
async function openSession(rig, show) {
  const { account, delegation, counts } = rig;
  const agent = { perCallLimit, agentRef: delegation.reference, linked: delegation.linked };
  await show({
    name: 'session',
    ...agent,
    tool,
    args,
    payer: account.address,
    balance: await rig.balance(),
    counts: { ...counts },
  });

  return agent;
}
/** @param {Rig} rig @param {Show} show */
async function requestOffer(rig, show) {
  const { quote, counts, did } = rig;
  const catalogue = await discover(rig);
  await show(catalogue);
  // One exchange, two views. The first shows the refusal. The next checks
  // the signed terms inside that very same response without a new call.
  const original = await quote();
  const { terms, hash } = original;
  // This run changes the tariff only after recovery. The first quote
  // must agree with the seller's listing before we ask for a signature.
  const listing = catalogue.tools.find(entry => entry.name === tool);
  assert.deepEqual(listing.price, { amount: terms.amount, unit: terms.currency });
  assert.deepEqual(counts, { signatures: 0, executions: 0, submissions: 0 });
  const challenge = {
    resultType: original.response.result.resultType,
    reason: original.required.reason,
    methods: original.required.accepts.map(option => option.method),
    wire: /** @type {import('./trace.mjs').Wire} */ ([
      ['Host → Seller gateway · capability only, no authorization', original.request],
      ['Seller gateway → Host · payment required and signed terms', original.response],
    ]),
    counts: { ...counts },
  };
  await show({ name: 'unpaid', ...challenge, request: original.request });
  await show({
    name: 'offer',
    ...challenge,
    rpcId: original.response.id,
    advertised:
      original.request.params._meta['io.modelcontextprotocol/clientCapabilities'].extensions[paid].methods,
    option: original.option,
    signedResource: resource,
    tool,
    args,
    terms,
    hash,
    did: did.id,
  });

  return original;
}
/** @param {Rig} rig @param {{actor:Awaited<ReturnType<typeof openSession>>,offer:Offer,show:Show}} context */
async function signOriginal(rig, { actor, offer, show }) {
  const { counts } = rig;
  const payment = await rig.authorize(offer);
  const { operationKey, meta, auth } = payment;
  const signedCounts = { ...counts };
  await show({
    name: 'authorize',
    wallet: payment.wallet,
    challengeId: offer.response.id,
    validBefore: auth.validBefore,
    validUntil: offer.terms.validUntil ?? null,
    ...actor,
    tool,
    args,
    operationKey,
    hash: offer.hash,
    nonce: auth.nonce,
    payer: auth.from,
    payee: auth.to,
    amount: auth.value,
    max: meta[paid].max.amount,
    counts: signedCounts,
  });

  return payment;
}

// Fault injection belongs to the harness. The wallet never signs a second
// amount. Preserve the original authorization for the actual purchase.
/** @param {Rig} rig @param {{authorization:Authorization,show:Show}} context */
async function testAlteredCopy(rig, { authorization, show }) {
  const { meta, auth } = authorization;
  const before = await rig.balance();
  const copy = structuredClone(meta);
  const altered = copy['x402/payment'].payload.authorization;
  altered.value = '10000';
  const wrong = rig.request(copy);
  const sent = wrong.params._meta['x402/payment'].payload;
  const original = meta['x402/payment'].payload;
  assert.notEqual(sent.authorization.value, auth.value);
  assert.ok(original.signature && sent.signature === original.signature, 'Expected the original signature');
  assert.deepEqual(sent.authorization, { ...auth, value: altered.value });

  const response = await rig.dispatch(wrong);
  const { result } = response;
  assert.equal(result?.isError, true, 'Expected an x402 refusal for the wrong amount');
  const reason = result.structuredContent.error;
  assert.match(reason, /10000.*20000/);
  assert.deepEqual(rig.counts, { signatures: 1, executions: 0, submissions: 0 });
  const balance = await rig.balance();
  assert.equal(balance, before, 'Rejected copy changed the wallet balance');
  await show({
    name: 'reject',
    tool,
    args,
    wire: [
      ['Host → Seller gateway · altered copy', captureMessage(wrong)],
      ['Seller gateway → Host', response],
    ],
    rpcId: wrong.id,
    offered: sent.authorization.value,
    required: auth.value,
    nonce: sent.authorization.nonce,
    reason,
    balance,
    counts: { ...rig.counts },
  });
}

/** @param {Rig} rig @param {{offer:Offer,authorization:Authorization}} context */
async function executeOnce(rig, { offer, authorization }) {
  const { counts, exchanges } = rig;
  const { host, first, lookup } = await recoverOperation(rig, { offer, authorization });
  const { purchase } = host;
  assert.deepEqual(counts, { signatures: 1, executions: 1, submissions: 1 });

  // Inspect the request at the tool boundary. Checking the host request
  // alone cannot tell us whether Billing leaked the payment credential.

  const [upstream] = exchanges;
  assert.ok(upstream, 'Missing tool exchange');
  const forwarded = upstream.request.params;
  assert.equal(forwarded.name, tool);
  assert.deepEqual(forwarded.arguments, args);
  assert.ok(!('x402/payment' in forwarded._meta), 'Payment leaked to tool');

  const proof = await verifySettlement(rig, { first, upstream, auth: authorization.auth, original: offer });
  return { host, purchase, first, lookup, upstream, ...proof };
}

async function verifySettlement(rig, { first, upstream, auth, original }) {
  const { tx, did } = rig;
  const { terms, offer } = original;
  // Observer only. Check the intercepted receipt against the transaction
  // observed by the relayer and the answer captured directly from the tool.
  const statement = first.result._meta[paid];
  assert.equal(statement.replayed, false);
  const receipt = statement.receipt.signature;
  const bundle = { did, offer, receipt, terms, arguments: args, result: first.result };
  const verified = await verify(bundle);
  assert.ok(
    verified.ok && verified.checks.filter(c => c.ok === true).length === 7,
    'Local signature, terms, nonce or result verification failed',
  );
  assert.equal(verified.receipt.version, 2);
  assert.equal(verified.receipt.transaction, tx);
  assert.equal(verified.receipt.nonce, auth.nonce);
  assert.equal(verified.receipt.amount, terms.amount);
  assert.equal(verified.receipt.resultHash, resultHash(upstream.result));
  assert.equal(statement.charged.amount, terms.amount);
  assert.equal(statement.settlement.transaction, tx);

  return { statement, receipt, verified, original };
}

/** @param {Rig} rig @param {PaidRun} context */
async function showExecution(rig, { execution, authorization, show }) {
  const { counts, did, tx } = rig;
  const { purchase, first, upstream, verified } = execution;
  const { auth } = authorization;
  const forwarded = upstream.request.params;
  // Execution and settlement share one paid call. Show each boundary separately.
  await show({
    name: 'execute',
    rpcId: purchase.id,
    operationKey: purchase.params._meta[paid].operationKey,
    wire: [
      ['Host → Seller gateway · original authorization', captureMessage(purchase)],
      ['Inside seller · Billing → Invoice MCP · stdio', upstream.request],
      ['Inside seller · Invoice MCP → Billing · read-only invoice balance', upstream.response],
    ],
    amount: purchase.params._meta['x402/payment'].payload.authorization.value,
    nonce: purchase.params._meta['x402/payment'].payload.authorization.nonce,
    resultHash: resultHash(upstream.result),
    transport: 'MCP over stdio',
    invoice: upstream.result.structuredContent,
    method: upstream.request.method,
    tool: forwarded.name,
    args: forwarded.arguments,
    metadata: Object.keys(forwarded._meta),
    output: upstream.result.content[0].text,
    counts: upstream.counts,
  });
  const balance = await rig.balance();
  await show({
    name: 'settle',
    rpcId: first.id,
    operationKey: verified.receipt.operationKey,
    receiptHash: receiptHash(execution.receipt),
    timeout: execution.host.timeout,
    wire: [['Seller gateway · captured before delivery · host got no JSON', first]],
    balance,
    amount: auth.value,
    payer: auth.from,
    payee: auth.to,
    tx,
    nonce: auth.nonce,
    resultHash: verified.receipt.resultHash,
    did: did.id,
    counts: { ...counts },
  });
  return balance;
}

/** @param {Rig} rig @param {{offer:Offer,show:Show}} context */
async function reprice(rig, { offer, show }) {
  const { counts, server, quote } = rig;
  const { hash, terms } = offer;
  // Make a fresh purchase distinguishable from the original one. Only
  // the catalogue changes. The probe gets a new quote without paying.
  server.creditsPerCall = 3;
  const current = await quote();
  assert.equal(current.terms.amount, '30000');
  assert.notEqual(current.hash, hash);
  assert.deepEqual(counts, { signatures: 1, executions: 1, submissions: 1 });
  await show({
    name: 'reprice',
    rpcId: current.response.id,
    wire: [
      ['Probe → Seller gateway', current.request],
      ['Seller gateway → Probe', current.response],
    ],
    tool,
    args,
    reason: current.required.reason,
    old: terms.amount,
    current: current.terms.amount,
    ...compareQuotes(offer, current),
    counts: { ...counts },
  });
  return current.terms.amount;
}

/** @param {Rig} rig @param {Omit<PaidRun,'show'> & {balance:string}} context */
async function checkRecovery(rig, { execution, authorization, balance }, { request, result, wire }) {
  const { purchase, first, receipt, statement, verified, original } = execution;
  const { operationKey, auth } = authorization;
  const { tx, counts } = rig;
  // A matching invoice balance alone could be a second run. Compare the signed
  // receipt, result hash and counters to rule out execution or payment twice.
  assert.notEqual(request.id, purchase.id);
  assert.ok(result, 'Recovery failed');
  const replay = result._meta[paid];
  assert.equal(replay.replayed, true);
  assert.equal(replay.receipt.signature, receipt, 'The original signed receipt changed');
  assert.deepEqual(replay, { ...statement, replayed: true });
  assert.equal(resultHash(result), verified.receipt.resultHash);
  assert.deepEqual(result._meta['x402/payment-response'], first.result._meta['x402/payment-response']);
  assert.deepEqual(counts, { signatures: 1, executions: 1, submissions: 1 });
  const wallet = await rig.balance();
  assert.equal(wallet, balance, 'Replay changed the wallet balance');
  const step = {
    rpcId: request.id,
    previousId: purchase.id,
    wire,
    tool,
    args,
    balance: wallet,
    operationKey,
    nonce: auth.nonce,
    amount: replay.charged.amount,
    output: result.content[0].text,
    replayed: replay.replayed,
    receiptHash: receiptHash(replay.receipt.signature),
    resultHash: resultHash(result),
    tx,
    counts: { ...counts },
  };
  // Build the buyer export solely from the quote, request and delivered reply.
  const bundle = {
    did: rig.did,
    offer: original.offer,
    terms: original.terms,
    arguments: purchase.params.arguments,
    receipt: replay.receipt.signature,
    result,
  };
  return { step, bundle };
}
