import { paid } from '../protocol.mjs';
import { amount } from '../exchanges.mjs';
import { quoteHashes } from '../quote-hashes.mjs';

/**
 * @typedef {Exclude<import('../trace.mjs').Step, {name:'base'}>} PurchaseStep
 * @typedef {[label:string, message:string, packet?:number]} Line
 * @typedef {{terms:{method:string,terms:{amount:string}}[]}} Challenge
 */

// Only the short display label loses the prefix. All checks use full values.
export const tag = value => value.replace(/^sha256:|^call_|^0x/, '').slice(0, 8);

// The two slides read the same refusal. The chosen method determines the
// array position, which can change independently of the payment options.
/** @param {import('../trace.mjs').Step<'unpaid'|'offer'>} step */
function challenge(step) {
  const result = /** @type {{_meta:Record<string,Challenge>}} */ (step.wire[1][1].result);
  return result._meta[paid];
}

/** @param {import('../trace.mjs').Step<'offer'>} step @returns {Line[]} */
function terms(step) {
  const quote = challenge(step);
  const index = quote.terms.findIndex(row => row.method === step.option.method);
  const { termsHash } = quoteHashes(step.args, step.terms);
  return [
    ['Reply #' + step.rpcId, 'result._meta["' + paid + '"].terms[' + index + '].terms', 1],
    ['argumentsHash', '"sha256:" + H(' + JSON.stringify(step.args) + ')'],
    ['Seller terms', 'tool + argumentsHash + amount + currency + payee'],
    ['termsId', '"t-" + H(body)[0:16] → ' + step.terms.termsId],
    ['Agent checks', 'H(body + termsId) = ' + tag(termsHash) + ' = signed termsHash'],
  ];
}

/** @param {Extract<PurchaseStep,{metric:string}>} s @returns {Line[]} */
function evidence(s) {
  const edits = {
    invoiceId: 'Edit arguments.invoiceId only',
    argumentsHash: 'Edit invoiceId and recompute argumentsHash',
    price: 'Replace terms.amount with the new catalogue price',
    payee: 'Replace terms.payee with the buyer’s address',
    answer: 'Set amountDue to zero, keep the original text',
    signature: 'Flip bit 0 of the first signature byte',
  };
  const reference = {
    argumentsHash: 'arguments against terms.argumentsHash',
    termsHash: 'terms against the seller’s signed termsHash',
    resultHash: 'tool result against the signed resultHash',
    'Ed25519 signature': 'receipt signature with the seller’s public key',
  };
  return [
    ['Test copy', edits[s.name]],
    ['Buyer checks', reference[s.metric]],
    ['Verifier', s.check + ' failed  ·  ' + s.passed.length + ' other checks passed'],
  ];
}

// Show only the public fields needed to follow the exchange. Never print
// a payment payload, wallet credential or raw authorization signature.
/** @param {PurchaseStep} s @returns {Line[]} */
export function dialogue(s) {
  if ('metric' in s) return evidence(s);
  switch (s.name) {
    case 'session':
      return [
        ['Agent → Wallet', 'Request a test wallet for an invoice lookup'],
        ['Billing', 'Verify the agent’s local Ed25519 grant'],
        ['Wallet → Agent', 'Balance ' + amount(s.balance) + '  ·  no live funds'],
      ];
    case 'discover':
      return [
        ['Agent → MCP', '#' + s.wire[0][1].id + ' server/discover  ·  MCP ' + s.version, 0],
        ['MCP → Agent', 'Supports x402 and get-outcome', 1],
        ['Agent → MCP', '#' + s.wire[2][1].id + ' tools/list  ·  request the catalogue', 2],
        ...s.tools.map(
          tool => /** @type {Line} */ (['MCP → Agent', tool.name + '  ·  ' + amount(tool.price.amount), 3]),
        ),
      ];
    case 'unpaid': {
      const quote = challenge(s);
      const x402 = quote.terms.find(row => row.method === 'x402');
      return [
        ['Agent → MCP', s.request.params.name + '(' + JSON.stringify(s.request.params.arguments) + ')', 0],
        ['MCP → Agent', 'structuredContent  ·  PaymentRequired', 1],
        ['Signed offer', 'result._meta["' + paid + '"]'],
        [
          'Agent selects',
          'terms[' + quote.terms.indexOf(x402) + ']  ·  x402  ·  ' + amount(x402.terms.amount),
        ],
      ];
    }
    case 'offer':
      return terms(s);
    case 'authorize':
      return [
        ['Billing wallet', amount(s.amount) + ' ≤ ' + s.perCallLimit + ' USDC limit from step 1', 0],
        ['Nonce ' + tag(s.nonce), 'SHA-256(JCS({operationKey, termsHash}))', 1],
        ['Wallet signs', 'EIP-3009 · from, to, value, time window, nonce', 2],
        ['MCP recovery', 'ai.inite/paid-calls.operationKey  ·  ' + tag(s.operationKey), 3],
        ['x402/payment', 'payment-identifier.info.id       ·  ' + tag(s.operationKey), 3],
      ];
    case 'reject':
      return [
        ['Agent → MCP', '#' + s.rpcId + ' tools/call  ·  altered x402/payment', 0],
        ['Billing', 'authorization.value  ' + s.offered + ' ≠ ' + s.required + ' required'],
        ['MCP → Agent', 'result.isError = true  ·  amount mismatch', 1],
      ];
    case 'execute':
      return [
        ['Agent → MCP', '#' + s.rpcId + ' tools/call  ·  original signed payment', 0],
        ['params._meta', 'ai.inite/paid-calls + x402/payment'],
        ['Inside seller', 'Billing verifies and strips x402/payment'],
        ['Billing → Tool', 'tools/call  ·  invoiceId = ' + s.args.invoiceId, 1],
        ['Tool → Billing', s.output, 2],
      ];
    case 'settle':
      return [
        [
          'Settlement',
          amount(s.amount) +
            '  ·  tx ' +
            tag(s.tx) +
            (s.confirmation ? '  ·  block ' + s.confirmation.block : '  ·  simulated'),
        ],
        ['Billing saves', 'Answer + receipt signed over key and resultHash'],
        ['result._meta', 'x402/payment-response + ai.inite/paid-calls'],
        ['MCP ✕ Agent', 'Reply #' + s.rpcId + ' dropped before delivery', 0],
      ];
    case 'recover':
      return [
        ['Agent restores', 'operationKey + approved termsHash from disk'],
        ['Agent → MCP', '#' + s.rpcId + ' get-outcome  ·  params.operationKey + _meta', 0],
        ['MCP → Agent', 'occurred  ·  savedResult + original receipt', 1],
        ['Server search', s.observation.source + ' · current record only'],
        ['Agent checks', 'Same tx ' + tag(s.tx) + ' + resultHash · no new charge'],
      ];
    case 'nonce':
      return [
        ['Agent → MCP', '#' + s.rpcId + ' tools/call  ·  reuse original payment proof', 0],
        ['New key', 'paid-calls.operationKey   ·  ' + tag(s.newKey)],
        ['Same new key', 'payment-identifier.info.id  ·  ' + tag(s.newKey)],
        ['Billing', 'SHA-256(JCS({operationKey, termsHash}))'],
        ['MCP → Agent', s.code + '  ·  ' + s.reason + '  ·  nonce mismatch', 1],
      ];
    case 'toolSwap':
      return [
        ['Agent → MCP', '#' + s.quoteId + ' ask for a quote on ' + s.alternate, 0],
        ['MCP → Agent', amount(s.alternateAmount) + '  ·  termsId ' + s.newId, 1],
        ['Agent → MCP', '#' + s.rpcId + ' change only params.name, keep old payment', 2],
        ['Billing', 'Compare the retry with the stored call hash'],
        ['MCP → Agent', s.code + '  ·  ' + s.reason + '  ·  different call', 3],
      ];
    case 'reprice':
      return [
        ['Seller', 'Update the tariff for future purchases'],
        ['Probe → MCP', '#' + s.rpcId + ' tools/call  ·  same invoice, no payment', 0],
        ['MCP → Probe', s.reason + '  ·  new signed offer', 1],
        ['Terms changed', s.changed.join(' + ') + '  ·  same argumentsHash'],
        ['termsId', s.oldId + ' → ' + s.newId],
      ];
    case 'replayAfterReprice':
      return [
        ['Agent → MCP', '#' + s.rpcId + ' tools/call  ·  identical params to #' + s.previousId, 0],
        ['Billing', 'Match buyer, key, original call and payment'],
        ['MCP → Agent', 'replayed = ' + s.replayed + '  ·  original tx ' + tag(s.tx), 1],
        ['Wallet', amount(s.balance) + ' remaining  ·  no second debit'],
        ['Compare step 9', 'Lookup used a key. This retry includes proof.'],
      ];
    case 'verify':
      return [
        ['Buyer checks', 'Seller key, offer and receipt signatures'],
        ['Purchase', 'Match terms, arguments and payment nonce'],
        ['Answer', 'Keep serverInfo in savedResult._meta'],
        ['Omit for hash', 'ai.inite/paid-calls + x402/payment-response'],
        [
          'Settlement',
          s.chainVerified
            ? 'Local Base logs match the transfer and nonce'
            : 'Simulated  ·  no on-chain check',
        ],
      ];
  }
}
