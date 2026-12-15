import { amount, short } from './exchanges.mjs';
import { changedFields } from './quote-hashes.mjs';
import { challenges, challengeNames } from './tamper.mjs';

/** @typedef {import('./trace.mjs').Steps['answer'] & {name: string}} ChallengeStep */

// Each comparison reads its reference from a different document. The terms
// authenticate the request only when the seller's offer covers those terms.
const references = {
  argumentsHash: ['terms.argumentsHash', 'arguments'],
  termsHash: ['signed offer.termsHash', 'terms'],
  resultHash: ['signed receipt.resultHash', 'tool result'],
};

function byte(value) {
  return Buffer.from(value, 'base64url')[0].toString(2).padStart(8, '0');
}

// Reveal only changed fields. The full inputs are available under Details.
function editLines(step, paint) {
  const { name, before, after } = step;
  const line = (path, a, b) =>
    '    ' + paint('2', path.padEnd(18)) + paint('1;32', a) + '  →  ' + paint('1;31', b);
  const change = (path, format = JSON.stringify) => line(path, format(before), format(after));
  switch (name) {
    case 'argumentsHash':
      return [line('invoiceId', step.invoiceId, step.trialInvoiceId), change('argumentsHash', short)];
    case 'payee':
      return [change('payee', short), '    Seller payout address  →  buyer’s own wallet'];
    case 'price':
      return [change('amount'), change('Lookup fee', amount)];
    case 'answer':
      return [
        change('amountDue'),
        '    ' +
          paint('2', 'Text still says'.padEnd(18)) +
          JSON.parse(step.comparisons.find(c => c.metric === 'resultHash').input).content[0].text,
      ];
    case 'signature':
      return [change('Signature byte 0', byte), '    Only bit 0 changes. The receipt body stays identical.'];
    default:
      return [change('invoiceId'), '    The original argumentsHash still refers to ' + before + '.'];
  }
}

// Change is relative to the original export. PASS/FAIL compares the edited
// value to its reference, which may itself have been edited (step 15).
/** @param {ChallengeStep} step */
function hashChanges(step, paint) {
  const status = metric => {
    const row = step.comparisons.find(c => c.metric === metric);
    const changed = row.actual !== row.originalHash;
    const keys = changedFields(JSON.parse(row.originalInput), JSON.parse(row.input));
    return (
      metric + ' ' + (changed ? paint('1;33', 'changed') + ' (' + keys.join(', ') + ')' : paint('2', 'same'))
    );
  };
  return '    ' + status('argumentsHash') + '  ·  ' + status('termsHash');
}

/** @param {ChallengeStep} step */
function decisions(step, paint) {
  const passed = name => step.checks.find(c => c.name === name)?.ok;
  const check = (ok, text) => '    ' + paint(ok ? '1;32' : '1;31', ok ? '✓ PASS  ' : '✕ FAIL  ') + text;
  const compare = metric => {
    const row = step.comparisons.find(c => c.metric === metric);
    const [source, input] = references[metric];
    const prefix = metric === 'argumentsHash' ? '"sha256:" + ' : '';
    return check(row.ok, prefix + 'SHA-256(JCS(' + input + ')) ' + (row.ok ? '=' : '≠') + ' ' + source);
  };
  if (step.name === 'signature')
    return [
      check(passed('key'), 'Seller DID lists the key used by the offer and receipt'),
      check(passed('offer'), 'Ed25519 signature on the original offer'),
      check(passed('receipt'), 'Ed25519 signature on the edited receipt'),
      '    Same public key     ' + short(step.sellerKey.split('#').at(-1)),
      '    Verify signature    ' + paint('32', step.expected) + '  →  ' + paint('1;31', step.actual),
    ];
  const result = step.name === 'answer';
  const [source, input] = references[step.metric];
  return [
    result
      ? check(passed('receipt'), 'Seller signature on the receipt')
      : check(passed('offer'), 'Seller signature on the offer'),
    ...(result
      ? [compare('termsHash'), compare('resultHash')]
      : [compare('termsHash'), compare('argumentsHash')]),
    '    ' + paint('2', source.padEnd(27)) + paint('1;32', short(step.expected)),
    '    ' + paint('2', ('Hash of edited ' + input).padEnd(27)) + paint('1;31', short(step.actual)),
  ];
}

/** @param {ChallengeStep} step */
export function comparison(step, { paint, stage = 3, roomy = false }) {
  const spec = challenges[step.name];
  const title = (number, text) => paint('1;36', '  ' + number + '  ') + paint('1', text);
  const space = roomy ? [''] : [];
  const path = step.name === 'argumentsHash' ? 'arguments.invoiceId + ' + step.field : step.field;
  const edit = [
    paint('2', '  Who    ') + paint('36', 'TEST HARNESS  ── edited export ──▶  BUYER · LOCAL VERIFIER'),
    paint('2', '  Why    ') + spec.why,
    '',
    title('1', 'What  ') + spec.what,
    ...space,
    '    ' + paint('2', 'Field'.padEnd(18)) + path,
    ...editLines(step, paint),
    '    ' + paint('2', 'Kept'.padEnd(18)) + spec.kept,
  ];
  if (stage === 1) return edit;
  const audit = [
    ...edit,
    hashChanges(step, paint),
    title('2', 'Buyer checks the copy') + paint('36', ' · verify/paid-call.mjs → verify()'),
    ...space,
    ...decisions(step, paint),
  ];
  if (stage === 2) return audit;
  return [
    ...audit,
    '',
    '  ' +
      paint('1;31', '3  REJECTED') +
      '  ' +
      step.check +
      ' failed · ' +
      step.passed.length +
      ' other checks passed',
    ...space,
    paint('1;36', '  Check  ') + spec.outcome,
    paint('2', '  Original intact · no server call · open Details for the exact inputs'),
  ];
}

// Inspecting a recorded step must never rerun a tool, a payment or the verifier.
/** @param {ChallengeStep} step */
export function proofLines(step, paint) {
  const title = text => paint('1;36', '  ' + text);
  const lines = [
    title('Reading this exchange · buyer runs verify/paid-call.mjs offline'),
    '  ' + step.reason,
    hashChanges(step, paint),
    '  Changes compare the copy with step 4. PASS compares a hash with its reference.',
    '',
    title('Seven checks on the edited copy · execution order'),
  ];
  const labels = {
    key: 'DID lists the seller key',
    offer: 'Ed25519 offer signature',
    receipt: 'Ed25519 receipt signature',
    'same deal': 'Offer and receipt describe the same deal',
    terms: 'Compare both termsHash and argumentsHash',
    payer: 'Derive nonce from termsHash and purchase key',
    answer: 'Hash the tool result against the receipt',
  };
  for (const { name, ok } of step.checks) {
    lines.push('    ' + paint(ok ? '32' : '1;31', ok ? 'PASS  ' : 'FAIL  ') + name.padEnd(12) + labels[name]);
  }
  if (step.name === 'signature')
    lines.push(
      '',
      title('Ed25519 · same signed header and payload'),
      '  Public key ID  ' + step.sellerKey,
      '  Original signature (base64url)',
      '    ' + step.before,
      '  Edited signature (base64url)',
      '    ' + step.after,
    );
  // Lead with the mismatch, followed by the successful comparisons.
  for (const row of step.comparisons.toSorted((a, b) => Number(a.ok) - Number(b.ok))) {
    const [source, input] = references[row.metric];
    lines.push('', title('SHA-256 · ' + input + ' · canonical JSON (RFC 8785)'));
    const changed = row.originalInput !== row.input;
    const marked = (text, style) => {
      if (!changed) return text;
      const values = [step.before, step.after, step.invoiceId, step.trialInvoiceId];
      return text.replace(/"[^"]*"/g, token => {
        const value = token.slice(1, -1);
        if (step.invoiceId === step.trialInvoiceId && value === step.invoiceId) return token;
        return values.includes(value) ? paint(style, token) : token;
      });
    };
    if (changed)
      lines.push(
        '  Original input',
        '    ' + marked(row.originalInput, '1;32'),
        '  Original ' + row.metric,
        '    ' + paint('32', row.originalHash),
      );
    lines.push(
      '  Verifier input',
      '    ' + marked(row.input, '1;31'),
      '  Reference from ' + source,
      '    ' + paint('32', row.expected),
      '  Computed ' + row.metric,
      '    ' + paint(row.ok ? '32' : '1;31', row.actual),
    );
  }
  return lines;
}

export const comparisonMode = name =>
  'OFFLINE TEST  ' + (challengeNames.indexOf(name) + 1) + '/' + challengeNames.length;
