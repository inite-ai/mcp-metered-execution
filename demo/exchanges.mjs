import { canonical } from '../verify/paid-call.mjs';
import { forChallenges, challengeNames } from './tamper.mjs';
export const short = s => (s.length > 28 ? s.slice(0, 14) + '…' + s.slice(-8) : s);
export const amount = raw => {
  const n = BigInt(raw);
  const cents = (n % 1000000n)
    .toString()
    .padStart(6, '0')
    .replace(/0{1,4}$/, '');
  return n / 1000000n + '.' + cents + ' USDC';
};
const agentLabel = d => (d.linked ? 'INITE Auth · ' : 'Local test agent · ') + d.agentRef;
const call = d => d.tool + '(' + JSON.stringify(d.args) + ')';

/**
 * @typedef {import('./trace.mjs').Steps} Steps
 * @typedef {[label:string,value:string]} Field
 * @typedef {[route:string,fields:Field[]]} Section
 */
/** @param {Steps['recover'] | Steps['replayAfterReprice']} d @returns {Section[]} */
function replaySections(d) {
  const lookup = !('newPrice' in d);
  return [
    [
      lookup
        ? 'Host → Billing get-outcome · #' + d.previousId + ' → #' + d.rpcId + ' · FSIG #20 proposal'
        : 'Host → Paid MCP server · #' + d.previousId + ' → #' + d.rpcId + ' · identical params',
      [
        [lookup ? 'params.operationKey' : 'operationKey', d.operationKey],
        lookup
          ? ['Client restart', d.savedBy + ' → ' + d.restoredBy + ' · no payment sent']
          : ['Nonce', short(d.nonce) + ' · same signature'],
      ],
    ],
    [
      lookup
        ? 'Billing → Host · occurred · answer available'
        : 'Paid MCP server → Host · ' + amount(d.newPrice) + ' · new purchases only',
      [
        ['Answer', d.output + '  ·  replayed = ' + d.replayed],
        ['Receipt SHA-256', short(d.receiptHash) + '  MATCH'],
        ['Transaction', short(d.tx) + '  MATCH'],
        ['Original fee', amount(d.amount) + ' · wallet still ' + amount(d.balance)],
      ],
    ],
  ];
}

/** @param {Steps['toolSwap'] | Steps['reprice']} d @returns {Field[]} */
function quoteDelta(d) {
  return [
    ['argumentsHash', (d.sameArguments ? 'same' : 'changed') + '  ·  ' + short(d.argumentsHash)],
    ['termsHash', short(d.oldHash) + ' → ' + short(d.newHash)],
  ];
}

// Each section pairs the observed request with its outcome. Only display
// selected payment fields; the signed payment itself is a bearer credential.
/** @type {{[K in keyof Steps]: (data: Steps[K]) => Section[]}} */
export const exchanges = {
  session: d => [
    [
      'Host → INITE Billing wallet (test)',
      [
        ['Agent', agentLabel(d)],
        ['Wallet', d.payer],
        ['Balance', amount(d.balance)],
        ['Limit per call', d.perCallLimit + ' USDC'],
        ['Access', 'Ed25519 grant verified · test wallet only'],
      ],
    ],
    [
      'Agent goal',
      [
        ['Question', 'How much is still due on ' + d.args.invoiceId + '?'],
        ['Next', 'Ask for the tool catalogue via tools/list.'],
      ],
    ],
  ],
  discover: d => [
    [
      'server/discover · MCP ' + d.version + ' · INITE Billing gateway',
      [
        ['params._meta', d.supported.join(' / ') + '  ·  capability only'],
        ['Shared method', d.supported.filter(m => d.accepted.includes(m)).join(' / ')],
      ],
    ],
    [
      'tools/list · available tools',
      [
        ...d.tools.map(
          ({ name, price, description }) =>
            /** @type {Field} */ ([name, amount(price.amount) + ' · ' + description]),
        ),
        ['Required input', d.required.join(', ')],
        ['Selected tool', d.tool + '  ·  read amount due'],
        ['Recovery', 'call-outcome · get-outcome by operationKey'],
      ],
    ],
  ],
  unpaid: d => [
    [
      'Paid MCP server → Host · reply #' + d.request.id + ' · result.isError = true',
      [
        ['structuredContent', 'PaymentRequired  ·  x402 v2'],
        ['result._meta', d.reason + '  ·  ' + 'x402 offer available'],
      ],
    ],
  ],
  reject: d => [
    [
      '1  Edit tools/call #' + d.rpcId + ' · x402/payment.payload.authorization.value',
      [
        ['Signed original', amount(d.required) + ' · value = "' + d.required + '"'],
        ['Altered copy', amount(d.offered) + ' · value = "' + d.offered + '"'],
        ['Unchanged', 'Wallet signature and nonce ' + short(d.nonce)],
      ],
    ],
    [
      '2  Seller · INITE Billing → checkAuthorization()',
      [
        ['Compare fee', '✕ FAIL  ' + d.offered + ' sent ≠ ' + d.required + ' required'],
        ['Billing reply', 'result.isError = true · REJECTED · amount mismatch'],
        ['Server message', d.reason],
        ['Stopped here', 'No tool run · no transfer · wallet ' + amount(d.balance)],
      ],
    ],
  ],
  offer: d => [
    [
      'Paid MCP server → Host · signed offer · reply #' + d.rpcId + ' · no new request',
      [
        ['Original call', call(d)],
        ['Host selects', d.option.method + ' · ' + d.option.scheme + ' · ' + d.option.network],
        ['Price / payTo', amount(d.terms.amount) + '  /  ' + short(d.terms.payee)],
      ],
    ],
    [
      'Host · H(x) = SHA-256(JCS(x)) · canonical JSON, UTF-8',
      [
        ['1  arguments', canonical(d.args)],
        ['   argumentsHash', '"sha256:" + H(arguments) → ' + short(d.terms.argumentsHash)],
        ['2  terms body', '{tool, argumentsHash, amount, currency, payee}'],
        ['   Billing termsId', '"t-" + first 16 hex of H(body) → ' + d.terms.termsId],
        ['3  termsHash', 'H(terms with termsId) → ' + short(d.hash)],
      ],
    ],
  ],

  authorize: d => [
    [
      'INITE draft · MCP uses _meta · HTTP checkout uses Idempotency-Key',
      [
        ['Offer from reply', '#' + d.challengeId + ' · ' + call(d)],
        ['Agent', agentLabel(d)],
        ['Spending limit', d.perCallLimit + ' USDC · validUntil ' + (d.validUntil ?? 'absent')],
        ['termsHash', short(d.hash)],
        ['operationKey', d.operationKey],
      ],
    ],
    [
      'INITE Billing wallet → Host · payment-identifier.info.id = operationKey',
      [
        ['Payer → payTo', short(d.payer) + ' → ' + short(d.payee)],
        ['Signed original', amount(d.amount) + ' · x402/payment · EIP-3009'],
        ['Nonce', short(d.nonce) + ' · bound to key + terms'],
        ['validBefore', d.validBefore + ' · exclusive, Unix seconds'],
      ],
    ],
  ],

  execute: d => [
    [
      'Host → Paid MCP server · original request #' + d.rpcId,
      [
        ['tools/call', call(d)],
        ['operationKey', d.operationKey],
        ['x402/payment', amount(d.amount) + ' · signed lookup fee'],
      ],
    ],
    [
      'Inside the server · the host is still waiting',
      [
        ['Authorization', 'ACCEPTED · one read-only lookup'],
        ['Invoice balance', d.output],
        ['resultHash', short(d.resultHash)],
        ['Tool receives', 'invoiceId · no x402/payment'],
      ],
    ],
  ],

  settle: d => [
    [
      'Paid MCP server · result._meta · same request #' + d.rpcId,
      [
        ['Lookup fee paid', amount(d.amount) + ' · wallet now ' + amount(d.balance)],
        [
          'x402/payment-response',
          short(d.tx) + (d.confirmation ? ' · block ' + d.confirmation.block : ' · simulated'),
        ],
        ['ai.inite/paid-calls', 'Signed resultHash ' + short(d.resultHash)],
        ['Signed operationKey', d.operationKey],
        ['Receipt SHA-256', short(d.receiptHash)],
      ],
    ],
    [
      'Host · reply #' + d.rpcId + ' lost on the return path',
      [
        ['Transport', d.timeout + ' · injected by the harness'],
        ['Received', 'No answer · no receipt · settlement unknown'],
      ],
    ],
  ],

  nonce: d => [
    [
      '1  Edit tools/call #' + d.rpcId + ' · one operationKey in both fields',
      [
        ['Original operationKey', d.operationKey],
        ['New key in both', d.newKey],
        ['Unchanged', amount(d.amount) + ' · signature · termsHash ' + short(d.hash)],
      ],
    ],
    [
      '2  Seller · INITE Billing → begin() · before tool execution',
      [
        ['Required nonce', 'SHA-256(JCS({operationKey, termsHash}))'],
        ['Old key + terms', short(d.nonce) + '  ✓ PASS · signed nonce'],
        ['New key + terms', short(d.required) + '  ✕ FAIL · different nonce'],
        ['Billing reply', d.code + ' · ' + d.reason + ' · REJECTED'],
        ['Stopped here', 'No new lookup or debit · wallet ' + amount(d.balance)],
      ],
    ],
  ],

  toolSwap: d => [
    [
      '1  Signed prices · same invoice ' + d.args.invoiceId + ' · change only params.name',
      [
        ['Paid call', d.tool.padEnd(18) + amount(d.amount) + '  ·  paid once'],
        ['Other tool', d.alternate.padEnd(18) + amount(d.alternateAmount) + '  ·  quote #' + d.quoteId],
        ...quoteDelta(d),
        ['Retry #' + d.rpcId, 'Original key, arguments, nonce and signature'],
      ],
    ],
    [
      '2  INITE Billing · compare call fingerprints for the same key',
      [
        ['Stored purchase', short(d.stored) + '  ·  ' + d.tool],
        ['Attempted retry', short(d.attempted) + '  ✕ FAIL · name changed'],
        ['Billing reply', d.code + ' · ' + d.reason + ' · REJECTED'],
        ['Reason', d.detail],
      ],
    ],
  ],

  reprice: d => [
    [
      'Buyer · HAS RECEIPT',
      [
        ['Original fee', amount(d.old) + ' · paid once'],
        ['Catalogue price', amount(d.old) + ' → ' + amount(d.current)],
      ],
    ],
    [
      'Test probe → Paid MCP server → Test probe · #' + d.rpcId,
      [
        ['tools/call', call(d)],
        ['Response', d.reason + '  ·  ' + amount(d.current)],
        ...quoteDelta(d),
        ['Changed terms', d.changed.join(' + ')],
      ],
    ],
  ],

  recover: replaySections,
  replayAfterReprice: replaySections,

  ...forChallenges(() => () => []),
  verify: d => [
    [
      'Recovered answer · ' + d.output,
      [
        ['Keep in _meta', d.keptMeta.join(', ')],
        ['Exclude from hash', 'ai.inite/paid-calls · x402/payment-response'],
        ['Fee / wallet balance', amount(d.amount) + ' / ' + amount(d.balance)],
        ['If outcome added', short(d.misplacedHash) + '  ✕ FAIL'],
        ['Signed resultHash', short(d.resultHash) + '  MATCH'],
        ['Receipt SHA-256', short(d.receiptHash) + '  MATCH'],
      ],
    ],
    [
      'Buyer → verifier · transaction ' + short(d.tx),
      [
        [
          'Checks passed',
          d.checks.length +
            ' · ' +
            (d.chainVerified ? 'includes local Anvil logs' : 'signatures, terms, nonce and answer'),
        ],
        [
          'Settlement',
          d.chainVerified
            ? 'Local fork · transfer and nonce verified'
            : 'Simulated · no on-chain verification',
        ],
        ['Tamper tests', challengeNames.length + ' copies rejected · original ACCEPTED'],
      ],
    ],
  ],
  base: d => [
    [
      'Saved buyer bundle → Local verifier',
      [
        ['Historical call', call(d) + '  ·  ' + amount(d.amount)],
        ['Tool provenance', 'Stand-in used in the original mainnet run'],
        ['Key source', 'Bundled DID document. No live domain lookup.'],
        ['resultHash', short(d.resultHash)],
      ],
    ],
    [
      'Verifier → Saved Base logs',
      [
        ['Checked at', d.observation.checkedAt + ' · snapshot matched · live unchecked'],
        ['Transaction', d.tx],
        ['Block / payTo', d.block + '  /  ' + short(d.payee)],
        ['Checks passed', d.checks.length + '  ·  ' + d.checks.join(', ')],
        ['Changes rejected', d.rejected.join(', ')],
      ],
    ],
  ],
};
