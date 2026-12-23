import assert from 'node:assert/strict';
import { quoteHashes } from './quote-hashes.mjs';
import { statusTool } from './invoices.mjs';

export const paid = 'ai.inite/paid-calls';
export const baseUSDC = 'eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
export const outcomeExtension = 'io.github.kingyewchoo/call-outcome';
export const revision = '2026-07-28';
export const versionKey = 'io.modelcontextprotocol/protocolVersion';
export const capabilitiesKey = 'io.modelcontextprotocol/clientCapabilities';
export const clientKey = 'io.modelcontextprotocol/clientInfo';
export const serverKey = 'io.modelcontextprotocol/serverInfo';
const capabilities = { extensions: { [paid]: { methods: ['x402'] } } };
export const declared = {
  [versionKey]: revision,
  [clientKey]: { name: 'INITE', version: '0.3.0' },
  [capabilitiesKey]: capabilities,
};

// Only local MCP messages enter the trace. Remove the spendable signature
// before a message crosses the worker boundary, including in --json mode.
function redactPayment(meta) {
  const payment = meta?.['x402/payment'];
  if (payment) {
    const { authorization } = payment.payload;
    payment.payload = { authorization, signature: '[redacted]' };
  }
}

export function captureMetadata(meta) {
  const copy = structuredClone(meta);
  redactPayment(copy);
  return copy;
}

export function captureMessage(message) {
  const copy = structuredClone(message);
  redactPayment(copy.params?._meta);
  return copy;
}

/** @returns {Promise<import('./trace.mjs').Step<'discover'>>} */
export async function discover(rig) {
  const probe = rig.rpc('server/discover', { _meta: declared });
  const hello = await rig.dispatch(probe);
  const info = hello.result;
  assert.equal(info?.resultType, 'complete', 'Expected completed discovery');
  assert.ok(info.supportedVersions.includes(revision), 'Incompatible MCP revision');
  assert.ok(info.capabilities.tools, 'Missing tools capability');
  const seller = info.capabilities.extensions?.[paid];
  const supported = capabilities.extensions[paid].methods;
  assert.ok(
    Array.isArray(seller?.methods) && seller.methods.some(method => supported.includes(method)),
    'No shared paid-calls method',
  );
  assert.ok(info.capabilities.extensions[outcomeExtension], 'Billing did not advertise get-outcome');
  const list = rig.rpc('tools/list', { _meta: declared });
  const catalogue = await rig.dispatch(list);
  assert.equal(catalogue.result?.resultType, 'complete');
  const { tools } = catalogue.result;
  const alternative = tools.find(row => row.name === statusTool);
  assert.ok(alternative, 'Status tool missing from the catalogue');
  const entry = tools.find(row => row.name === rig.tool);
  assert.ok(entry, 'Requested tool not found in the catalogue');
  assert.ok(entry.inputSchema.required.includes('invoiceId'));
  assert.deepEqual(alternative.inputSchema, entry.inputSchema);
  const listings = tools.map(({ name, description, _meta }) => {
    const tariff = _meta?.[paid];
    assert.equal(tariff?.basis, 'fixed', 'Expected a fixed catalogue price');
    assert.equal(tariff.price.unit, baseUSDC, 'Expected a Base USDC catalogue price');
    assert.match(tariff.price.amount, /^\d+$/, 'Expected atomic USDC');
    return { name, description, price: tariff.price, chargesErrors: tariff.chargesErrors };
  });
  assert.deepEqual(rig.counts, { signatures: 0, executions: 0, submissions: 0 });
  return {
    name: 'discover',
    server: info._meta?.[serverKey]?.name ?? 'MCP server',
    version: revision,
    tools: listings,
    supported,
    accepted: seller.methods,
    tool: entry.name,
    required: entry.inputSchema.required,
    description: entry.description,
    wire: [
      ['Host → Seller gateway', probe],
      ['Seller gateway → Host', hello],
      ['Host → Seller gateway', list],
      ['Seller gateway → Host', catalogue],
    ],
    counts: { ...rig.counts },
  };
}

// A failed tool, a free answer or an unrelated JSON-RPC error must never
// prompt a signature. Use the challenge for THIS id, tool and arguments.
export function selectOffer(request, response) {
  assert.equal(response.id, request.id, 'Wrong challenge id');
  assert.equal(response.jsonrpc, '2.0');
  if (response.error?.code === -32402)
    throw Error(
      'Billing returned legacy -32402. Run the demo with the pinned Billing version (omit --billing).',
    );
  const { result } = response;
  assert.ok(
    !response.error && result?.resultType === 'complete' && result.isError === true,
    'Expected an MCP tool refusal',
  );
  const data = result._meta?.[paid];
  assert.ok(data, 'Missing paid-calls challenge');
  assert.equal(data.reason, 'payment_required', 'Unexpected refusal');
  const supported = request.params._meta[capabilitiesKey].extensions[paid].methods;
  const option = data.accepts.find(
    item =>
      supported.includes(item.method) &&
      item.method === 'x402' &&
      item.scheme === 'exact' &&
      item.network === 'eip155:8453',
  );
  assert.ok(option, 'No supported exact x402 option on Base');
  const row = data.terms.find(item => item.method === option.method);
  assert.ok(row?.offer?.signature, 'Signed terms missing');
  const required = result.structuredContent;
  assert.equal(required?.x402Version, 2);
  assert.equal(result.content[0]?.type, 'text');
  // A diagnostic belongs to the tool envelope. Compare the complete
  // x402 payloads independently of optional human-readable explanations.
  const { problem, ...paymentRequired } = required;
  const text = JSON.parse(result.content[0].text);
  assert.deepEqual(text, Object.hasOwn(text, 'problem') && problem ? required : paymentRequired);
  const { method, ...requirements } = option;
  assert.equal(method, 'x402');
  assert.deepEqual(required.accepts[0], requirements, 'Different x402 terms');
  assert.equal(required.resource.url, 'mcp://tool/' + request.params.name);
  assert.equal(required.extensions[paid].info.termsHash, row.termsHash);
  assert.deepEqual(required.extensions[paid].info.terms, row.terms);
  assert.deepEqual(required.extensions['offer-receipt'].info.offers[0], { ...row.offer, acceptIndex: 0 });
  const { terms } = row;
  assert.equal(terms.tool, request.params.name, 'Wrong tool');
  const hashes = quoteHashes(request.params.arguments, terms);
  assert.equal(terms.argumentsHash, hashes.argumentsHash, 'Wrong arguments');
  assert.equal(row.termsHash, hashes.termsHash, 'Wrong terms hash');
  assert.equal(terms.amount, option.amount, 'Price mismatch');
  assert.equal(terms.currency, baseUSDC, 'Expected a Base USDC offer');
  assert.deepEqual(data.price, { amount: terms.amount, unit: terms.currency }, 'Conflicting offer price');
  assert.equal(terms.payee.toLowerCase(), option.payTo.toLowerCase(), 'Payee mismatch');
  assert.equal(terms.currency, option.network + '/erc20:' + option.asset.toLowerCase(), 'Currency mismatch');
  return { row, option };
}
