// Optional integration. Only the demo command loads Billing's in-memory gateway.
// One process per run: Billing's demo installs a local tool and chain for the process.
import { sellerEndpoint } from './seller-endpoint.mjs';
import { purchaseRequest } from './invoices.mjs';
import { makeWallet, perCallLimit } from './test-wallet.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { boundNonce } from '../verify/paid-call.mjs';

import { paid, declared, selectOffer } from './protocol.mjs';
export { paid };
// In the delegated wallet API, Billing builds this context from an INITE
// Auth token. This harness calls the service directly with test identities.
// They do not supply the gateway's seller DID or the payer's signing key.
const { name: tool, arguments: args } = purchaseRequest;
// This reserved name identifies the in-process seller. No DNS or HTTP.
const origin = 'https://billing.test';
export const resource = origin + '/mcp/s/invoices';

function load(root) {
  if (!existsSync(resolve(root, 'scripts/paid-call-demo.ts'))) {
    throw Error(
      'Billing demo unavailable. See demo/README.md for --billing or run node demo/paid.mjs check.',
    );
  }
  if (process.argv.includes('--live')) throw Error('Live payments are disabled.');
  process.env.KEY_SEAL_SECRET = randomBytes(32).toString('base64');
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
async function invoiceBridge(billing, counts) {
  // Count at the simulated boundaries, independently of the gateway's receipt.
  const transport = billing('./src/workers/pinned-post');
  const { openLedger } = await import('./invoice-client.mjs');
  const ledger = await openLedger();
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

async function localSettlement(billing, { service, wallet, account, counts, node }) {
  const settlements = service.x402Calls.settlements;
  if (node) await node.attach({ billing, settlements, account });
  const chain = (await settlements.relayer()).client;
  // The stock demo chain has no balance ledger. Account for confirmed
  // transfers once per transaction, using the actual authorization value.
  const debits = new Map();
  wallet.usdcBalance =
    node?.balance ?? (async () => 1_000_000n - [...debits.values()].reduce((a, b) => a + b, 0n));
  const balance = async () => String(await wallet.usdcBalance(account.address));
  const submit = chain.sendRawTransaction;
  let tx;
  chain.sendRawTransaction = async input => {
    counts.submissions++;
    tx = await submit(input);
    return tx;
  };

  function record(response) {
    const transfer = response.result?._meta?.[paid]?.settlement;
    if (transfer?.transaction && !transfer.status && !node) {
      debits.set(transfer.transaction, BigInt(response.result._meta[paid].charged.amount));
    }
  }
  return {
    record,
    balance,
    settlements,
    chain,
    get tx() {
      return tx;
    },
  };
}

function buyer({ service, server, did, read }, { wallet, delegation, record, caller }) {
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
    record(response);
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

  async function authorize(original) {
    const { hash, terms } = original;
    // One key identifies one intended purchase across transport retries.
    // Recompute the nonce independently to catch a wallet that signs the
    // right amount but fails to bind it to this quote and purchase key.
    const operationKey = 'call_' + randomBytes(16).toString('hex');
    const { meta } = await wallet.signToolPayment(delegation.identity, {
      server: resource,
      tool,
      arguments: args,
      paymentRequired: original.required,
      maxAmount: perCallLimit,
      operationKey,
    });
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

    return { operationKey, meta, auth };
  }

  return { rpc, request, dispatch, call, quote, authorize };
}

// Each worker owns one in-memory seller, one wallet and one ledger.
/** @param {{node?:any,subject?:string}} [options] */
export async function createRig(root, options = {}) {
  const billing = load(root);
  const { callFingerprint, usdcUnit } = billing('./src/mcp/mcp-x402-calls');
  const seller = await createSeller(billing);
  const counts = { signatures: 0, executions: 0, submissions: 0 };
  const { wallet, account, delegation } = makeWallet(billing, { counts, origin, subject: options.subject });
  delegation.enter(delegation.identity);

  const settlement = await localSettlement(billing, {
    service: seller.service,
    account,
    wallet,
    counts,
    node: options.node,
  });
  const caller = { userId: 'demo', roles: [], isService: false };
  const client = buyer(seller, { wallet, delegation, record: settlement.record, caller });
  const bridge = await invoiceBridge(billing, counts);
  return {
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
    chain: settlement.chain,
    settlements: settlement.settlements,
    get tx() {
      return settlement.tx;
    },
  };
}
