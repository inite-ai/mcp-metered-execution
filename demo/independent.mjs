// Second implementation for this published Base example only. Deliberately
// independent of Billing, verify/paid-call.mjs and the seller's hash helpers.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { compactVerify, calculateJwkThumbprint, importJWK } from 'jose';
import { decodeFunctionData, parseAbi, recoverTypedDataAddress, toEventSelector, padHex } from 'viem';

const load = name =>
  JSON.parse(readFileSync(new URL('../verify/fixtures/' + name + '.json', import.meta.url), 'utf8'));
const token = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const networks = ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'];
const abi = parseAbi([
  'function transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)',
]);
const same = (a, b) => typeof a === 'string' && a.toLowerCase() === b?.toLowerCase();
const digest = value => {
  // JSON from the fixture has string keys, no duplicate names or lone surrogates.
  const json = JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, v[k]]),
        )
      : v,
  );
  return createHash('sha256').update(json).digest('hex');
};

class EvidenceMismatch extends Error {}

async function remote(url, hash, fetcher) {
  async function rpc(method, params) {
    const res = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const reply = await res.json();
    if (!res.ok || !reply.result || reply.error) throw Error(new URL(url).hostname + ' missing ' + method);
    return reply.result;
  }
  const [chainId, tx, receipt, head] = await Promise.all([
    rpc('eth_chainId', []),
    rpc('eth_getTransactionByHash', [hash]),
    rpc('eth_getTransactionReceipt', [hash]),
    rpc('eth_blockNumber', []),
  ]);
  const block = await rpc('eth_getBlockByNumber', [receipt.blockNumber, false]);
  if (
    ![head, receipt.blockNumber, chainId].every(
      v => /^0x[0-9a-f]+$/i.test(v) && Number.isSafeInteger(Number(v)),
    ) ||
    Number(head) < Number(receipt.blockNumber) ||
    !block.hash ||
    !Array.isArray(block.transactions) ||
    !tx.hash ||
    !receipt.transactionHash ||
    !tx.blockHash ||
    !receipt.blockHash ||
    !Array.isArray(receipt.logs)
  )
    throw Error('Incomplete RPC response');
  if (
    Number(chainId) !== 8453 ||
    tx.hash !== hash ||
    receipt.transactionHash !== hash ||
    tx.blockHash !== block.hash ||
    receipt.blockHash !== block.hash ||
    !block.transactions.includes(hash)
  )
    throw new EvidenceMismatch('Inconsistent RPC evidence');
  return {
    tx,
    receipt,
    timestamp: Number(block.timestamp),
    blockHash: block.hash,
    block: Number(receipt.blockNumber),
    tip: Number(head),
    source: new URL(url).hostname,
  };
}

async function verifyChain(evidence, receipt) {
  const { tx, receipt: mined, timestamp } = evidence;
  const { args } = decodeFunctionData({ abi, data: tx.input });
  const [from, to, value, validAfter, validBefore, nonce, signature] = args;
  const payer = await recoverTypedDataAddress({
    domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: token },
    primaryType: 'TransferWithAuthorization',
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    message: { from, to, value, validAfter, validBefore, nonce },
    signature,
  });
  const logs = mined.logs.filter(log => same(log.address, token));
  const event = (type, topics) =>
    logs.find(
      log =>
        log.topics[0] === toEventSelector(type) &&
        topics.every((v, i) => same(padHex(v, { size: 32 }), log.topics[i + 1])),
    );
  const transfer = event('Transfer(address,address,uint256)', [from, to]);
  return {
    'USDC destination': same(tx.to, token),
    'successful settlement': mined.status === '0x1',
    'transfer arguments':
      same(from, receipt.payer) &&
      same(to, receipt.payTo) &&
      String(value) === receipt.amount &&
      nonce === receipt.nonce,
    'EIP-3009 signature': same(payer, from),
    'authorization window': validAfter < BigInt(timestamp) && BigInt(timestamp) < validBefore,
    'AuthorizationUsed log': Boolean(event('AuthorizationUsed(address,bytes32)', [from, nonce])),
    'Transfer log': Boolean(transfer) && BigInt(transfer.data) === value,
  };
}

export async function crossCheck(bundle = load('base-mainnet-call'), live = false, fetcher = fetch) {
  const { did, terms, result } = bundle;
  const [method] = did.verificationMethod;
  const jwk = method.publicKeyJwk;
  const key = await importJWK(jwk, 'EdDSA');
  const read = async value => {
    const { payload, protectedHeader } = await compactVerify(value, key, { algorithms: ['EdDSA'] });
    return { kid: protectedHeader.kid, data: JSON.parse(Buffer.from(payload).toString()) };
  };
  const offer = await read(bundle.offer),
    receipt = await read(bundle.receipt);
  const o = offer.data,
    r = receipt.data;
  const { ['ai.inite/paid-calls']: statement, ['x402/payment-response']: payment, ...other } = result._meta;
  const answer = { ...result };
  delete answer._meta;
  if (Object.keys(other).length) answer._meta = other;
  const checks = {
    'seller resource':
      o.resourceUrl === 'https://billing.example/mcp/s/weather' &&
      did.id === 'did:web:billing.example:mcp:s:weather',
    'key controller': method.controller === did.id,
    'assertion key': did.assertionMethod.includes(method.id),
    'Ed25519 key': jwk.kty === 'OKP' && jwk.crv === 'Ed25519',
    'key thumbprint': method.id === did.id + '#' + (await calculateJwkThumbprint(jwk)),
    'signed offer': offer.kid === method.id,
    'signed receipt': receipt.kid === method.id,
    scheme: o.scheme === 'exact',
    network: o.network === 'eip155:8453' && o.network === r.network,
    asset: same(o.asset, token) && same(r.asset, token),
    'terms ID': terms.termsId === o.termsId && o.termsId === r.termsId,
    'resource binding': r.resourceUrl === o.resourceUrl,
    'terms digest': digest(terms) === o.termsHash,
    'receipt terms': o.termsHash === r.termsHash,
    'arguments digest': terms.argumentsHash === 'sha256:' + digest(bundle.arguments),
    payee: same(o.payTo, terms.payee),
    price: terms.amount === o.amount && o.amount === r.amount,
    currency: terms.currency === 'eip155:8453/erc20:' + token,
    'nonce binding':
      r.bound === true &&
      r.nonce === '0x' + digest({ idempotencyKey: r.idempotencyKey, termsHash: r.termsHash }),
    'result digest': digest(answer) === r.resultHash,
    'embedded receipt': statement.receipt.signature === bundle.receipt,
    method: statement.method === 'x402',
    'charged amount': statement.charged.amount === r.amount,
    'charged unit': statement.charged.unit === terms.currency,
    'settlement transaction': statement.settlement.transaction === r.transaction,
    'settlement payer': same(statement.settlement.payer, r.payer),
    'settlement network': statement.settlement.network === r.network,
    'payment success': payment.success === true,
    'payment transaction': payment.transaction === r.transaction,
    'payment payer': same(payment.payer, r.payer),
    'payment network': payment.network === r.network,
    'payment amount': payment.amount === r.amount,
  };
  function requireAll(values) {
    const failures = Object.keys(values).filter(name => values[name] !== true);
    if (failures.length) throw Error('Rejected: ' + failures.join(', '));
  }
  requireAll(checks);
  const saved = load('base-mainnet-call-chain');
  if (saved.transaction !== r.transaction || saved.block !== 68168062)
    throw Error('Unexpected Base purchase');
  // Header at block 68168062, read from both listed RPCs. The compact
  // repository snapshot contains the logs and input but omits the header.
  // Keep each source's verdict even if the other one fails. The two
  // nodes may have different tips while agreeing about the transfer block.
  async function observe(url) {
    const source = url ? new URL(url).hostname : 'snapshot';
    const window = { transaction: r.transaction, network: r.network, block: saved.block };
    /** @param {'matched'|'confirmed'|'mismatch'|'unavailable'} status
     * @param {{checks?:string[],failed?:string[],blockHash?:string,confirmations?:number,window?:{transaction:string,network:string,block:number,tip:number}}} [details] */
    const result = (status, details = {}) => ({
      source,
      window,
      checkedAt: new Date().toISOString(),
      status,
      exhausted: status === 'confirmed' || status === 'matched',
      ...details,
    });
    try {
      const evidence = url ? await remote(url, r.transaction, fetcher) : { ...saved, timestamp: 0x6b195bb4 };
      const checks = await verifyChain(evidence, { ...r, payTo: o.payTo });
      const failed = Object.keys(checks).filter(key => checks[key] !== true);
      if (failed.length || evidence.block !== saved.block) return result('mismatch', { failed });
      if (!url) return result('matched', { checks: Object.keys(checks) });
      return result('confirmed', {
        checks: Object.keys(checks),
        blockHash: evidence.blockHash,
        window: { ...window, tip: evidence.tip },
        confirmations: evidence.tip - evidence.block + 1,
      });
    } catch (error) {
      return result(error instanceof EvidenceMismatch ? 'mismatch' : 'unavailable');
    }
  }
  const observations = await Promise.all((live ? networks : [null]).map(observe));
  const passed = observations.filter(row => row.status === 'matched' || row.status === 'confirmed');
  const disagreement = live && passed.length === 2 && passed[0].blockHash !== passed[1].blockHash;
  const ok = passed.length === observations.length && !disagreement;
  const names = [...Object.keys(checks), ...(passed[0]?.checks ?? [])];
  return {
    ok,
    observed: disagreement
      ? 'RPCs disagree on the transfer block.'
      : ok
        ? names.length + ' checks including ' + passed[0].checks.length + ' chain checks per source.'
        : 'Incomplete evidence. See each source below.',
    observations,
    sources: observations.map(s => s.source),
    checks: names,
    tx: r.transaction,
  };
}
