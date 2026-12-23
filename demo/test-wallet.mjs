import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { delegate } from './delegation.mjs';

// The demo host sets the same ceiling as the test wallet's per-payment policy.
export const perCallLimit = '0.05';

// A single approved purchase. AgentPaymentsService does the policy checks,
// builds the authorization and produces the two MCP metadata entries.
export function makeWallet(
  billing,
  { counts, subject, origin, signatureLimit = 1, limits = {}, sharedCap = null },
) {
  const { AgentPaymentsService } = billing('./src/wallet/agent-payments.service');
  const { generatePrivateKey, privateKeyToAccount } = billing('viem/accounts');
  const account = privateKeyToAccount(generatePrivateKey());
  const delegation = delegate(account.address, subject);
  const agent = {
    status: 'active',
    limits: { perPayment: perCallLimit, daily: '1', monthly: '5', ...limits, merchants: [origin] },
  };
  const agentIds = new Map();
  // One disposable wallet per rig. Billing controls the checks and the
  // host serializes sends. PostgreSQL concurrency is tested in Billing.
  const payments = [];
  const store = {
    wallet: { findUniqueOrThrow: async () => ({ agentDailyRaw: sharedCap, agentMonthlyRaw: null }) },
    $transaction: fn => fn(store),
    $executeRaw: async () => {},
    walletAgent: { update: async () => {} },
    walletAgentPayment: {
      findFirst: async ({ where }) =>
        payments.find(row =>
          where.OR.some(
            match =>
              match.nonce === row.nonce || (match.operationHash && match.operationHash === row.operationHash),
          ),
        ) ?? null,
      findMany: async ({ where }) =>
        where.validBefore ? payments.filter(row => row.validBefore <= where.validBefore.lte) : payments,
      create: async ({ data }) => {
        const row = { ...data, id: randomUUID(), createdAt: new Date(), status: 'signing' };
        payments.push(row);
        return row;
      },
      update: async ({ where, data }) =>
        Object.assign(
          payments.find(row => row.id === where.id),
          data,
        ),
    },
  };
  const wallet = new AgentPaymentsService(store, {
    enter: async context => {
      const wallet = delegation.enter(context);
      const { agentDid } = context;
      if (!agentIds.has(agentDid)) agentIds.set(agentDid, randomUUID());
      return { agent: { ...agent, id: agentIds.get(agentDid), agentDid, walletId: wallet.id }, wallet };
    },
    spentSince: async (agentId, since) =>
      payments
        .filter(row => row.agentId === agentId && row.createdAt >= since)
        .reduce((sum, row) => sum + BigInt(row.valueRaw), 0n),
    accountUrl: () => origin + '/wallet',
  });

  // Billing calls this hook with (wallet, agent, payload).
  wallet.signPayload = async (...[, , payload]) => {
    counts.signatures++;
    assert.ok(counts.signatures <= signatureLimit, 'Unexpected wallet signature');
    const data = JSON.parse(payload);
    delete data.types.EIP712Domain;
    return account.signTypedData(data);
  };
  return { wallet, account, delegation };
}
