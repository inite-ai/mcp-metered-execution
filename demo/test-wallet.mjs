import assert from 'node:assert/strict';
import { delegate } from './delegation.mjs';

// The demo host sets the same ceiling as the test wallet's per-payment policy.
export const perCallLimit = '0.05';

// A single approved purchase. AgentPaymentsService does the policy checks,
// builds the authorization and produces the two MCP metadata entries.
export function makeWallet(billing, { counts, subject, origin }) {
  const { AgentPaymentsService } = billing('./src/wallet/agent-payments.service');
  const { generatePrivateKey, privateKeyToAccount } = billing('viem/accounts');
  const account = privateKeyToAccount(generatePrivateKey());
  const delegation = delegate(account.address, subject);
  const agent = {
    id: 'demo',
    agentDid: delegation.identity.agentDid,
    status: 'active',
    limits: { perPayment: perCallLimit, daily: '1', monthly: '5', merchants: [origin] },
  };
  const store = {
    $transaction: fn => fn(store),
    $executeRaw: async () => {},
    walletAgent: { update: async () => {} },
    walletAgentPayment: {
      findFirst: async () => null,
      findMany: async () => [],
      create: async ({ data }) => ({ ...data, id: 'one', status: 'signing' }),
    },
  };
  const wallet = new AgentPaymentsService(store, {
    enter: async context => ({ agent, wallet: delegation.enter(context) }),
    spentSince: async () => 0n,
  });

  // Billing calls this hook with (wallet, agent, payload).
  wallet.signPayload = async (...[, , payload]) => {
    counts.signatures++;
    assert.equal(counts.signatures, 1, 'The wallet tried to sign twice');
    const data = JSON.parse(payload);
    delete data.types.EIP712Domain;
    return account.signTypedData(data);
  };
  return { wallet, account, delegation };
}
