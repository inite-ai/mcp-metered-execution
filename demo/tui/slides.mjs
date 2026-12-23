import { tag } from './dialogue.mjs';
import { amount } from '../exchanges.mjs';
import { challenges } from '../tamper.mjs';

/**
 * @typedef {import('../trace.mjs').Step} Step
 * @typedef {[actor: string, focus: string, detail: string, evidence: string]} Panel
 * @typedef {{
 *   problem: string, left: Panel, right: Panel, link: '→' | '✕' | '≠' | '↔' | '│' | '+',
 *   result: [status: string, reason: string], tone: 'good' | 'bad' | 'wait' | 'info'
 * }} Slide
 */

const address = value => value.slice(0, 6) + '…' + value.slice(-4);
const key = value => 'operationKey  ' + value.slice(0, 13) + '…';
const receipt = value => 'Receipt  ' + tag(value);
const due = value => value.replace(/^Invoice /, '');
const bits = value => Buffer.from(value, 'base64url')[0].toString(2).padStart(8, '0');

/** @param {Extract<Step, {metric: string}>} s @returns {Slide} */
function editedCopy(s) {
  // Step 15 edits both the argument and its digest. The digest now matches,
  // but the resulting terms no longer match the seller's signed offer.
  const edits = {
    invoiceId: ['invoiceId', s.before, s.after, 'The new invoice ID fails the offer’s argumentsHash check.'],
    argumentsHash: [
      'Rehashed invoice',
      s.invoiceId,
      s.trialInvoiceId,
      'Rehashing the arguments breaks the signed terms hash.',
    ],
    payee: [
      'Payee',
      address(s.before),
      address(s.after),
      'The signed terms bind the payee to the seller’s wallet.',
    ],
    price: ['Lookup fee', s.before, s.after, 'The signed offer fixes the fee at purchase time.'],
    answer: ['Amount due', s.before, s.after, 'Hashing the full result exposes the false zero.'],
    signature: [
      'Signature byte 0',
      s.before,
      s.after,
      'Ed25519 verification detects the single changed bit.',
    ],
  };
  const [field, before, after, reason] = edits[s.name];
  const show = value => {
    switch (s.name) {
      case 'signature':
        return bits(value);
      case 'price':
        return amount(value);
      case 'answer':
        return value + ' USDC';
      default:
        return value;
    }
  };
  const detail = hash => (s.name === 'argumentsHash' ? 'argumentsHash  ' + tag(hash) : field);
  return {
    problem: challenges[s.name].title,
    left: ['Original', show(before), detail(s.before), s.metric + '  ' + tag(s.expected)],
    right: ['Edited copy', show(after), detail(s.after), s.metric + '  ' + tag(s.actual)],
    link: '≠',
    tone: 'bad',
    result: ['REJECTED', reason],
  };
}

/** @param {Exclude<Step, {name: 'base'}>} s @returns {Slide} */
export function slideFor(s) {
  if ('metric' in s) return editedCopy(s);
  switch (s.name) {
    case 'session':
      return {
        problem: 'Can the agent pay to look up ' + s.args.invoiceId + '?',
        left: [
          'Agent',
          s.linked ? 'INITE Auth identity' : 'Local test agent',
          'Grant verified',
          'Agent  ' + s.agentRef,
        ],
        right: [
          'INITE Billing wallet',
          amount(s.balance),
          s.perCallLimit + ' USDC per call',
          address(s.payer),
        ],
        link: '→',
        tone: 'good',
        result: ['READY', 'The grant limits test spending. No live funds move.'],
      };
    case 'discover': {
      const selected = s.tools.find(tool => tool.name === s.tool);
      const other = s.tools.find(tool => tool.name !== s.tool);
      return {
        problem: 'Which tool returns the amount still due?',
        left: [
          'Agent host',
          'tools/list',
          'server/discover',
          'params._meta supports ' + s.supported.join('/'),
        ],
        right: [
          'Seller MCP · INITE Billing',
          selected.name,
          other.name,
          'Required  ·  ' + s.required.join(', '),
        ],
        link: '↔',
        tone: 'info',
        result: ['SELECTED', 'x402 is a capability. The wallet has signed nothing.'],
      };
    }
    case 'unpaid': {
      const { params, id } = s.request;
      return {
        problem: 'Why call without paying the listed price?',
        left: [
          'Agent  ·  tools/call #' + id,
          params.name,
          'invoiceId  ' + params.arguments.invoiceId,
          '_meta  ·  capability only',
        ],
        right: [
          'MCP server  ·  reply #' + id,
          s.reason,
          'result.isError = true',
          'Signed x402 offer attached',
        ],
        link: '↔',
        tone: 'wait',
        result: ['TOOL BLOCKED', 'The refusal carries the signed offer. No tool ran.'],
      };
    }
    case 'offer':
      return {
        problem: 'Does the signed price cover this exact call?',
        left: [
          'Seller  ·  reply #' + s.rpcId,
          amount(s.terms.amount),
          s.option.method + '  ·  ' + s.option.network,
          'Payee  ' + address(s.terms.payee),
        ],
        right: [
          'Agent  ·  H = SHA-256(JCS)',
          s.tool,
          'argumentsHash  ' + tag(s.terms.argumentsHash),
          'termsHash      ' + tag(s.hash),
        ],
        link: '→',
        tone: 'good',
        result: ['VERIFIED', 'Verify reply #' + s.rpcId + ' locally. No second quote request.'],
      };
    case 'authorize':
      return {
        problem: 'How does the wallet bind payment to one purchase?',
        left: [
          'Agent creates a purchase key',
          key(s.operationKey),
          'call_ + 16 random bytes in hex',
          'One approval for this purchase',
        ],
        right: [
          'Seller quote  ·  reply #' + s.challengeId,
          'termsHash  ' + tag(s.hash),
          s.tool + '  ·  ' + s.args.invoiceId,
          amount(s.amount) + ' → ' + address(s.payee),
        ],
        link: '+',
        tone: 'info',
        result: [
          'SIGNED  ·  params._meta ready  ·  no transfer',
          'The nonce binds one purchase key to one signed quote.',
        ],
      };
    case 'reject':
      return {
        problem: 'What if the signed fee is lowered on a copy?',
        left: ['Signed original', amount(s.required), 'value = ' + s.required, 'Nonce  ' + tag(s.nonce)],
        right: [
          'Edited request #' + s.rpcId,
          amount(s.offered),
          'value = ' + s.offered,
          'Same signature and nonce',
        ],
        link: '≠',
        tone: 'bad',
        result: ['REJECTED', 'Only the copy changed. Next send the signed original.'],
      };
    case 'execute':
      return {
        problem: 'Did the agent pay the invoice or buy a lookup?',
        left: [
          'Agent  ·  tools/call #' + s.rpcId,
          s.tool,
          key(s.operationKey),
          'Signed fee  ' + amount(s.amount),
        ],
        right: [
          'Paid MCP server',
          s.invoice.amountDue + ' ' + s.invoice.currency + ' due',
          'Invoice  ' + s.invoice.invoiceId,
          'resultHash  ' + tag(s.resultHash),
        ],
        link: '→',
        tone: 'wait',
        result: ['WAITING', 'The fee buys a lookup. The invoice stays unpaid.'],
      };
    case 'settle':
      return {
        problem: 'What if the agent times out after being charged?',
        left: ['Agent  ·  request #' + s.rpcId, s.timeout, 'No answer or receipt', key(s.operationKey)],
        right: [
          'Paid MCP server',
          amount(s.amount) + ' collected',
          receipt(s.receiptHash),
          'resultHash  ' + tag(s.resultHash),
        ],
        link: '✕',
        tone: 'bad',
        result: ['REPLY LOST', 'Seller saved it. Buyer timed out. Wallet ' + amount(s.balance) + '.'],
      };
    case 'recover':
      return {
        problem: 'How can a restarted agent avoid paying twice?',
        left: ['Restarted agent', 'get-outcome #' + s.rpcId, key(s.operationKey), 'No payment sent'],
        right: [
          'Billing  ·  saved reply #' + s.previousId,
          due(s.output),
          receipt(s.receiptHash),
          'resultHash  ' + tag(s.resultHash),
        ],
        link: '↔',
        tone: 'good',
        result: ['RECOVERED', 'Same key, no new signature. Wallet ' + amount(s.balance) + '.'],
      };
    case 'nonce':
      return {
        problem: 'Can a new purchase reuse the signature?',
        left: [
          'Original purchase',
          key(s.operationKey),
          'Signed nonce  ' + tag(s.nonce),
          'termsHash     ' + tag(s.hash),
        ],
        right: [
          'New request #' + s.rpcId,
          key(s.newKey),
          'Needs nonce   ' + tag(s.required),
          'termsHash     ' + tag(s.hash),
        ],
        link: '≠',
        tone: 'bad',
        result: ['REJECTED', 'New key, different nonce. The old signature fails.'],
      };
    case 'toolSwap':
      return {
        problem: 'Same fee. Can the agent switch tools?',
        left: [
          'Paid call',
          s.tool,
          amount(s.amount) + '  ·  ' + s.args.invoiceId,
          'Call hash  ' + tag(s.stored),
        ],
        right: [
          'Retry #' + s.rpcId,
          s.alternate,
          amount(s.alternateAmount) + '  ·  ' + s.args.invoiceId,
          'Call hash  ' + tag(s.attempted),
        ],
        link: '≠',
        tone: 'bad',
        result: ['REJECTED', 'Billing checks the tool name against the saved call.'],
      };
    case 'reprice':
      return {
        problem: 'Does a price increase change the original deal?',
        left: ['Original purchase', amount(s.old), s.tool, 'termsHash  ' + tag(s.oldHash)],
        right: ['New quote  ·  probe #' + s.rpcId, amount(s.current), s.tool, 'termsHash  ' + tag(s.newHash)],
        link: '→',
        tone: 'info',
        result: ['NEW QUOTE', 'A new quote does not authorize a second purchase.'],
      };
    case 'replayAfterReprice':
      return {
        problem: 'Will retrying now cost the higher price?',
        left: [
          'Agent  ·  retry #' + s.rpcId,
          'Same authorization',
          key(s.operationKey),
          'New price  ' + amount(s.newPrice),
        ],
        right: [
          'Paid MCP server',
          due(s.output),
          receipt(s.receiptHash),
          'Original fee  ' + amount(s.amount),
        ],
        link: '↔',
        tone: 'good',
        result: ['REPLAYED', 'Replay returns the saved result. No second tool run.'],
      };
    case 'verify':
      return {
        problem: 'Does the recovered answer match the payment?',
        left: [
          'Recovered answer',
          due(s.output),
          'resultHash  ' + tag(s.resultHash),
          'Transfer  ' + tag(s.tx),
        ],
        right: [
          receipt(s.receiptHash),
          amount(s.amount) + ' lookup fee',
          'resultHash  ' + tag(s.resultHash),
          'Transfer  ' + tag(s.tx),
        ],
        link: '│',
        tone: 'good',
        result: [
          'VERIFIED',
          s.checks.length +
            ' checks passed. ' +
            (s.chainVerified
              ? 'Receipt and local Base logs match.'
              : 'Signed result and simulated fee match.'),
        ],
      };
  }
}
