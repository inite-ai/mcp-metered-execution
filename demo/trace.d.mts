// The public trace is shared by the Billing adapter, JSON output and terminal.
// The signed payment credential stays inside the adapter.
type Call = { tool: string; args: { invoiceId: string } };
type QuoteChange = ReturnType<typeof import('./quote-hashes.mjs').compareQuotes>;
type Agent = { perCallLimit: string; agentRef: string; linked: boolean };
type Counts = { signatures: number; executions: number; submissions: number };
type Payment = { nonce: string; amount: string; payer: string; payee: string };
type Receipt = { receiptHash: string; balance: string; tx: string; resultHash: string };

type RecoveredCall = Call &
  Receipt & {
    previousId: number;
    operationKey: string;
    nonce: string;
    amount: string;
    output: string;
    replayed: boolean;
  };

export type Wire = [route: string, message: Record<string, unknown>][];
type LocalSteps = {
  discover: {
    tools: {
      name: string;
      description: string;
      chargesErrors?: boolean;
      price: { amount: string; unit: string };
    }[];
    supported: string[];
    accepted: string[];
    server: string;
    version: string;
    tool: string;
    required: string[];
    description: string;
  };
  unpaid: {
    resultType: 'complete';
    reason: string;
    methods: string[];
    request: {
      id: number;
      jsonrpc: string;
      method: string;
      params: { name: string; arguments: { invoiceId: string }; _meta: Record<string, unknown> };
    };
  };
  session: Call & Agent & { payer: string; balance: string };
  reject: Call & { nonce: string; offered: string; required: string; reason: string; balance: string };
  offer: Call & {
    advertised: string[];
    resultType: 'complete';
    reason: string;
    methods: string[];
    option: { method: string; scheme: string; network: string };
    signedResource: string;
    terms: {
      tool: string;
      amount: string;
      payee: string;
      argumentsHash: string;
      currency: string;
      termsId: string;
    };
    hash: string;
    did: string;
  };
  authorize: Call &
    Payment &
    Agent & {
      wallet: { input: Record<string, unknown>; meta: Record<string, any> };
      validBefore: string;
      validUntil: string | null;
      challengeId: number;
      operationKey: string;
      hash: string;
      max: string;
    };
  execute: Call & {
    operationKey: string;
    nonce: string;
    amount: string;
    resultHash: string;
    transport: string;
    invoice: ReturnType<typeof import('./invoices.mjs').invoiceBalance>['structuredContent'];
    method: string;
    metadata: string[];
    output: string;
  };
  settle: Payment &
    Receipt & {
      operationKey: string;
      timeout: string;
      did: string;
      confirmation?: { block: string; gas: string; forkBlock: number };
    };
  nonce: {
    operationKey: string;
    newKey: string;
    nonce: string;
    required: string;
    hash: string;
    amount: string;
    balance: string;
    code: number;
    reason: string;
    detail: string;
  };
  toolSwap: Call &
    QuoteChange & {
      alternate: string;
      amount: string;
      alternateAmount: string;
      quoteId: number;
      operationKey: string;
      nonce: string;
      stored: string;
      attempted: string;
      balance: string;
      code: number;
      reason: string;
      detail: string;
    };
  reprice: Call & QuoteChange & { reason: string; old: string; current: string };
  replayAfterReprice: RecoveredCall & { newPrice: string };
  recover: RecoveredCall & {
    checkpoint: { operationKey: string; termsHash: string };
    observation: {
      source: string;
      window: { kind: string; operationKey: string };
      checkedAt: string;
      exhausted: boolean;
    };
    savedBy: number;
    restoredBy: number;
  };
};

type Exchange<K> = K extends 'session' | 'authorize'
  ? {}
  : K extends 'discover' | 'unpaid'
    ? { wire: Wire }
    : { wire: Wire; rpcId: number };

export type Steps = {
  [K in keyof LocalSteps]: LocalSteps[K] & Exchange<K> & { counts: Counts; fork?: boolean };
} & {
  [K in import('./tamper.mjs').Challenge]: {
    field: string;
    tool: string;
    invoiceId: string;
    amount: string;
    trialInvoiceId: string;
    passed: string[];
    checks: { name: string; ok: boolean }[];
    comparisons: {
      metric: string;
      originalInput: string;
      originalHash: string;
      input: string;
      expected: string;
      actual: string;
      ok: boolean;
    }[];
    sellerKey: string;
    metric: string;
    expected: string;
    actual: string;
    before: string;
    after: string;
    check: string;
    reason: string;
    tx: string;
    counts?: never;
    fork?: boolean;
  };
} & {
  verify: Awaited<ReturnType<typeof import('./verify-recovery.mjs').verifyRecovery>> & { fork?: boolean };
  base: Awaited<ReturnType<typeof import('./evidence.mjs').evidence>> & { counts?: never; fork?: never };
};

export type Step<K extends keyof Steps = keyof Steps> = {
  [P in K]: { name: P } & Steps[P];
}[K];
