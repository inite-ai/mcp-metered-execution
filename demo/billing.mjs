// Optional integration. Only the demo command loads Billing's in-memory gateway.
// One process per run: Billing's demo installs a local tool and chain for the process.
import { newOperationKey } from './operation.mjs';
import { sellerEndpoint } from './seller-endpoint.mjs';
import { purchaseRequest } from './invoices.mjs';
import { makeWallet, perCallLimit } from './test-wallet.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { boundNonce } from '../verify/paid-call.mjs';

import { paid, declared, selectOffer, captureMetadata } from './protocol.mjs';
export { paid };
// In the delegated wallet API, Billing builds this context from an INITE
// Auth token. This harness calls the service directly with test identities.
// They do not supply the gateway's seller DID or the payer's signing key.
const { name: tool, arguments: args } = purchaseRequest;
// This reserved name identifies the in-process seller. No DNS or HTTP.
const origin = 'https://billing.test';
export const resource = origin + '/mcp/s/invoices';

function load(root, testSeal) {
  if (!existsSync(resolve(root, 'scripts/paid-call-demo.ts'))) {
    throw Error(
      'Billing demo unavailable. See demo/README.md for --billing or run node demo/paid.mjs check.',
    );
  }
  if (process.argv.includes('--live')) throw Error('Live payments are disabled.');
  process.env.KEY_SEAL_SECRET = testSeal ?? randomBytes(32).toString('base64');
  const billing = createRequire(resolve(root, 'package.json'));
  billing('ts-node').register({
    transpileOnly: true,
    project: resolve(root, 'tsconfig.json'),
    scope: true,
    scopeDir: resolve(root),
    skipIgnore: true,
  });
  billing('@nestjs/common').Logger.overrideLogger(false);
  return billing;
}

async function createSeller(billing) {
  const { gateway } = billing('./scripts/paid-call-demo');
  const { didDocument, read, signerOf } = billing('./src/mcp/signed-terms');
  const service = gateway('10000');
  // The seller URL is a fixture, never user input. Only this exact logical
  // resource is allowed in the isolated worker, which has no HTTP seller.
  billing('./src/wallet/x402-client').checkSellerUrl = async value => {
    assert.equal(value, resource);
    return new URL(resource);
  };

  // Keep one store across the price change. Only the catalogue price changes.
  const configGet = service.config.get;
  service.config.get = name => (name === 'FRONTEND_URL' ? origin : configGet(name));
  const server = await service.prisma.mcpServer.findFirst();
  server.slug = 'invoices';
  server.name = 'Invoice ledger';
  service.prisma.mcpServer.findFirst = async () => ({ ...server });
  const did = didDocument(signerOf(server.id, resource));

  return { service, server, did, read };
}
async function invoiceBridge(billing, counts, drafts) {
  // Count at the simulated boundaries, independently of the gateway's receipt.
  const transport = billing('./src/workers/pinned-post');
  const { openLedger } = await import('./invoice-client.mjs');
  const ledger = await openLedger({ drafts });
  const exchanges = [];
  transport.postToPinnedAddress = async packet => {
    const message = JSON.parse(packet.body);
    const response = await ledger.forward(message);
    if (message.method === 'tools/call') {
      counts.executions++;
      exchanges.push({ request: message, response, result: response.result, counts: { ...counts } });
    }
    return {
      status: response ? 200 : 202,
      contentType: 'application/json',
      body: response ? JSON.stringify(response) : '',
    };
  };

  return { ledger, transport, exchanges };
}

async function localSettlement(billing, { service, wallet, account, counts, node, openingBalance }) {
  const settlements = service.x402Calls.settlements;
  if (node) await node.attach({ billing, settlements, account });
  const chain = (await settlements.relayer()).client;
  // Read mined rows independently of response delivery. Replays, late
  // confirmations and dropped replies cannot manufacture or hide a debit.
  const confirmed = async () => {
    const rows = await service.prisma.x402Payment.findMany();
    return rows.filter(row => row.status === 'mined' && row.payer === account.address.toLowerCase());
  };
  wallet.usdcBalance =
    node?.balance ??
    (async () =>
      (await confirmed()).reduce((balance, row) => balance - BigInt(row.settledRaw), openingBalance));
  const balance = async () => String(await wallet.usdcBalance(account.address));
  const submit = chain.sendRawTransaction;
  let tx;
  chain.sendRawTransaction = async input => {
    counts.submissions++;
    tx = await submit(input);
    return tx;
  };

  return {
    confirmed,
    balance,
    settlements,
    chain,
    get tx() {
      return tx;
    },
  };
}

function buyer({ service, server, did, read }, { wallet, delegation, caller }) {
  const send = sellerEndpoint({ service, server }, caller);
  let id = 0;
  const rpc = (method, params) => ({ jsonrpc: '2.0', id: ++id, method, params });
  function request(meta = {}, name = tool) {
    return rpc('tools/call', {
      name,
      arguments: args,
      _meta: { ...declared, ...structuredClone(meta) },
    });
  }

  async function dispatch(message) {
    const response = await send(message);
    if (response.result) assert.equal(response.result.resultType, 'complete', 'Expected complete MCP result');
    assert.equal(response.id, message.id, 'MCP response id mismatch');
    return response;
  }

  const call = (meta = {}) => dispatch(request(meta));

  async function quote(message = request()) {
    const response = await dispatch(message);
    const { row, option } = selectOffer(message, response);
    const offer = row.offer.signature;
    const signed = read(offer, did.verificationMethod[0].publicKeyJwk);
    assert.equal(signed?.payload.resourceUrl, resource, 'Invalid offer signature or resource');
    assert.equal(signed.payload.termsHash, row.termsHash);
    assert.equal(signed.payload.amount, row.terms.amount);
    assert.equal(signed.payload.payTo.toLowerCase(), row.terms.payee.toLowerCase());
    return {
      request: message,
      response,
      option,
      required: response.result._meta[paid],
      offer,
      terms: row.terms,
      hash: row.termsHash,
    };
  }

  async function authorize(
    original,
    { operationKey = newOperationKey(), identity = delegation.identity } = {},
  ) {
    const { hash, terms } = original;
    // One key identifies one intended purchase across transport retries.
    // Recompute the nonce independently to catch a wallet that signs the
    // right amount but fails to bind it to this quote and purchase key.
    const input = {
      server: resource,
      tool: original.request.params.name,
      arguments: original.request.params.arguments,
      maxAmount: perCallLimit,
      operationKey,
      paymentRequired: original.required,
    };
    const { meta } = await wallet.signToolPayment(identity, input);
    const auth = meta['x402/payment'].payload.authorization;
    assert.equal(auth.nonce, boundNonce(hash, operationKey));
    assert.equal(meta[paid].termsHash, hash);
    assert.equal(meta[paid].operationKey, operationKey);
    assert.equal(meta['x402/payment'].extensions['payment-identifier'].info.id, operationKey);
    assert.equal(auth.value, terms.amount);
    // The exact x402 offer fixes the amount carried in MCP metadata.
    // The host's higher spending limit stays local to the wallet.
    assert.equal(meta[paid].max.amount, auth.value);
    assert.equal(auth.to.toLowerCase(), terms.payee.toLowerCase());

    // This is a local service call. Only the public input and redacted
    // output enter the trace. The delegation context stays in this worker.
    return { operationKey, meta, auth, wallet: { input, meta: captureMetadata(meta) } };
  }

  return { rpc, request, dispatch, send, call, quote, authorize };
}

// Each worker owns one in-memory seller, one wallet and one ledger.
/** @typedef {{node?:any,subject?:string,drafts?:boolean,openingBalance?:bigint,
 *   testSeal?:string,sharedCap?:string,signatureLimit?:number,limits?:{daily?:string,monthly?:string,perPayment?:string}}} RigOptions
 * @param {RigOptions} [options] */
export async function createRig(root, options = {}) {
  const billing = load(root, options.testSeal);
  const { callFingerprint, usdcUnit } = billing('./src/mcp/mcp-x402-calls');
  const seller = await createSeller(billing);
  const counts = { signatures: 0, executions: 0, submissions: 0 };
  const { wallet, account, delegation } = makeWallet(billing, {
    counts,
    origin,
    subject: options.subject,
    signatureLimit: options.signatureLimit,
    limits: options.limits,
    sharedCap: options.sharedCap,
  });
  delegation.enter(delegation.identity);

  const settlement = await localSettlement(billing, {
    service: seller.service,
    account,
    wallet,
    counts,
    node: options.node,
    openingBalance: options.openingBalance ?? 1_000_000n,
  });
  const caller = { userId: 'demo', roles: [], isService: false };
  const client = buyer(seller, { wallet, delegation, caller });
  const bridge = await invoiceBridge(billing, counts, options.drafts);
  return {
    // Worker-only fixtures for fault injection. They never enter a trace.
    store: seller.service.prisma,
    // Separate authenticated buyer scope in the local gateway fixture.
    otherBuyer: { rpc: client.rpc, dispatch: sellerEndpoint(seller, { ...caller, userId: 'other-buyer' }) },
    clock: now => {
      const calls = seller.service.x402Calls;
      const begin = calls.begin.bind(calls);
      calls.begin = input => begin({ ...input, now });
    },
    openingBalance: options.openingBalance ?? 1_000_000n,
    localRpc: options.node?.localRpc,
    ...bridge,
    ...client,
    // Reconstruct the seller's comparison from the actual tools/call parameters.
    fingerprint(params) {
      const terms = params._meta[paid];
      return callFingerprint({
        server: resource,
        tool: params.name,
        arguments: params.arguments,
        payTo: params._meta['x402/payment'].payload.authorization.to,
        asset: usdcUnit(),
        max: terms.max.amount,
        operationKey: terms.operationKey,
      });
    },
    tool,
    account,
    delegation,
    counts,
    server: seller.server,
    did: seller.did,
    balance: settlement.balance,
    confirmed: settlement.confirmed,
    chain: settlement.chain,
    settlements: settlement.settlements,
    get tx() {
      return settlement.tx;
    },
  };
}
