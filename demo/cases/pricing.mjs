import assert from 'node:assert/strict';
import { amount } from '../exchanges.mjs';
import { discover, paid, baseUSDC } from '../protocol.mjs';
import { finish, lookup, prepare, proof, recovered, tag } from './evidence.mjs';

async function buyTwice(rig) {
  const first = await prepare(rig);
  const original = await rig.call(first.meta);
  const a = await proof(rig, first, original);
  const second = await prepare(rig);
  assert.equal(first.quote.hash, second.quote.hash);
  assert.notEqual(first.operationKey, second.operationKey);
  assert.notEqual(first.auth.nonce, second.auth.nonce);
  const next = await rig.call(second.meta);
  const b = await proof(rig, second, next);
  assert.notEqual(a.transaction, b.transaction);
  recovered(original, await lookup(rig, first.operationKey));
  recovered(next, await lookup(rig, second.operationKey));
  assert.equal(await rig.balance(), '960000');
  return finish(rig, [2, 2, 2, 2], {
    observed: 'Two purchases of the same invoice lookup cost 0.04 USDC.',
    facts: [
      ['Same quote', tag(first.quote.hash) + ' · ' + first.quote.terms.tool],
      ['First purchase', tag(a.operationKey) + ' → nonce ' + tag(a.nonce) + ' → tx ' + tag(a.transaction)],
      ['Second purchase', tag(b.operationKey) + ' → nonce ' + tag(b.nonce) + ' → tx ' + tag(b.transaction)],
      ['Lookup', 'Each key recovered its own signed receipt.'],
    ],
    action: 'Use a fresh key only for a new approved purchase.',
  });
}

function changedPrice(cost, reason) {
  return async rig => {
    const purchase = await prepare(rig);
    rig.server.creditsPerCall = cost;
    const reply = await rig.call(purchase.meta);
    assert.equal(reply.result.isError, true);
    const data = reply.result._meta[paid];
    assert.equal(data.reason, reason);
    const fresh = await rig.quote();
    assert.notEqual(fresh.hash, purchase.quote.hash);
    assert.equal(data.terms[0].termsHash, fresh.hash);
    assert.deepEqual(data.price, { amount: fresh.terms.amount, unit: baseUSDC });
    return finish(rig, [1, 0, 0, 0], {
      observed: reason + ' · old authorization refused.',
      facts: [
        ['Signed', amount(purchase.auth.value) + ' · termsHash ' + tag(purchase.quote.hash)],
        ['New offer', amount(fresh.terms.amount) + ' · termsHash ' + tag(fresh.hash)],
        [
          'MCP server',
          cost > 2
            ? 'New fee exceeds the exact signed amount.'
            : 'Even a lower price changes the signed terms.',
        ],
      ],
      action: 'Review the new offer before asking for a signature.',
    });
  };
}

async function catalogue(rig) {
  const list = await discover(rig);
  const before = list.tools.find(row => row.name === rig.tool).price;
  rig.server.creditsPerCall = 3;
  const quote = await rig.quote();
  assert.equal(before.amount, '20000');
  assert.equal(quote.terms.amount, '30000');
  return finish(rig, [0, 0, 0, 0], {
    observed: 'The catalogue price went stale before the unpaid call.',
    facts: [
      ['tools/list', amount(before.amount)],
      ['tools/call', amount(quote.terms.amount) + ' · signed offer'],
    ],
    action: 'Show the changed quote. Wait for fresh approval.',
  });
}

function walletRefusal(name, reason, options, setup) {
  return {
    name,
    options,
    expected: 'The wallet must stop before signing.',
    async run(rig) {
      const quote = await rig.quote();
      let refusal;
      await assert.rejects(
        rig.authorize(quote),
        error => {
          refusal = error && typeof error === 'object' && 'reason' in error ? error.reason : null;
          return refusal === reason;
        },
        'Unexpected wallet decision',
      );
      return finish(rig, [0, 0, 0, 0], {
        observed: 'Wallet refused · ' + refusal,
        facts: [
          ['Seller asks', amount(quote.terms.amount)],
          ['Test policy', setup],
          ['Payment', 'No signed authorization sent to the seller.'],
        ],
        action: 'Stop here. Resolve funding or approval first.',
      });
    },
  };
}

async function exactBalance(rig) {
  const p = await prepare(rig);
  const first = await rig.call(p.meta);
  await proof(rig, p, first);
  assert.equal(await rig.balance(), '0');
  recovered(first, await lookup(rig, p.operationKey));
  return finish(rig, [1, 1, 1, 1], {
    observed: 'The last 0.02 USDC paid once. Lookup still works.',
    facts: [
      ['Balance', '0.02 USDC → 0.00 USDC'],
      ['Lookup', 'Same receipt returned at zero balance.'],
    ],
    action: 'Recover with the saved key. No top-up is required.',
  });
}

async function unavailable(rig) {
  rig.server.x402CreditPrice = null;
  const reply = await rig.call();
  const meta = reply.result._meta[paid];
  assert.deepEqual(meta, { reason: 'unsupported_method', accepts: [] });
  assert.equal(reply.result.isError, true);
  assert.doesNotMatch(JSON.stringify(reply), /prepaid|ai\.inite\/credit/);
  return finish(rig, [0, 0, 0, 0], {
    observed: meta.reason + ' · no payment method selected.',
    facts: [
      ['Agent', 'Declared x402 only'],
      ['Seller', 'No x402 tariff · accepts = []'],
    ],
    action: 'Stop. Do not silently switch payment methods.',
  });
}

function expiry(retry) {
  return async rig => {
    const p = await prepare(rig);
    const first = retry ? await rig.call(p.meta) : undefined;
    const deadline = Number(p.auth.validBefore);
    rig.clock(new Date(deadline * 1000));
    const response = await rig.call(p.meta);
    if (retry) {
      assert.equal(response.result._meta[paid].replayed, true);
      assert.equal(response.result._meta[paid].receipt.signature, first.result._meta[paid].receipt.signature);
      await proof(rig, p, response);
    } else {
      assert.equal(response.result.isError, true);
      assert.match(response.result.structuredContent.error, /expir/i);
    }
    return finish(rig, retry ? [1, 1, 1, 1] : [1, 0, 0, 0], {
      observed: retry
        ? 'The saved receipt survives payment expiry.'
        : 'The first call arrived too late to settle.',
      facts: [
        ['Seller clock', 'now = validBefore = ' + deadline],
        ['Before expiry', retry ? 'Payment mined, answer retained.' : 'Only the wallet signed.'],
        ['MCP server', retry ? 'Returned the original answer.' : response.result.structuredContent.error],
      ],
      action: retry
        ? 'Keep the original receipt. No new payment.'
        : 'Ask for fresh terms before a new authorization.',
    });
  };
}

/** @type {import('./evidence.mjs').Scenario[]} */
export const pricing = [
  {
    name: 'Two intentional purchases',
    expected: 'Two keys buy two executions of identical terms.',
    run: buyTwice,
    options: { signatureLimit: 2 },
  },
  {
    name: 'Higher fee before first use',
    expected: 'Reject an increase after signing.',
    run: changedPrice(3, 'over_max'),
  },
  {
    name: 'Lower fee before first use',
    expected: 'Reject changed terms even below the cap.',
    run: changedPrice(1, 'terms_changed'),
  },
  { name: 'Stale catalogue', expected: 'A list entry alone cannot approve a higher fee.', run: catalogue },
  walletRefusal(
    'Per-payment cap',
    'over_payment_limit',
    { limits: { perPayment: '0.01' } },
    'Per-payment limit 0.01 USDC',
  ),
  walletRefusal(
    'Insufficient wallet balance',
    'insufficient_funds',
    { openingBalance: 19999n },
    'Balance 0.019999 USDC · short by one atomic unit',
  ),
  walletRefusal('Daily budget', 'over_daily_limit', { limits: { daily: '0.01' } }, 'Daily budget 0.01 USDC'),
  walletRefusal(
    'Monthly budget',
    'over_monthly_limit',
    { limits: { monthly: '0.01' } },
    'Monthly budget 0.01 USDC',
  ),
  {
    name: 'Exact remaining balance',
    expected: 'Spend exactly the available balance once.',
    run: exactBalance,
    options: { openingBalance: 20000n },
  },
  { name: 'No x402 offer', expected: 'An x402-only buyer receives no alternate debit.', run: unavailable },
  { name: 'Expired before first use', expected: 'No new execution at validBefore.', run: expiry(false) },
  {
    name: 'Expired after purchase',
    expected: 'An old authorization can identify a paid retry.',
    run: expiry(true),
  },
];
