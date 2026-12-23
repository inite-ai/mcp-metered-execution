import { amount, short } from './exchanges.mjs';
import { quoteInputs } from './quote-hashes.mjs';
import { timeline } from './timeline.mjs';

// The host, an observer and a verifier see different parts of the run.
// Keep the interpretation alongside the values captured on this step.
function quoteComparison(step) {
  return [
    ['argumentsHash', (step.sameArguments ? 'Unchanged' : 'Changed') + ' · ' + step.argumentsHash],
    ['Quote fields', step.changed.join(' + ') + ' changed in the fresh quote.'],
    ['Billing termsId', step.oldId + ' → ' + step.newId],
    ['Old termsHash', step.oldHash],
    ['New termsHash', step.newHash],
  ];
}

function observations(step) {
  switch (step.name) {
    case 'session':
      return [
        [
          'Identity',
          step.linked
            ? 'The login supplied reference ' + step.agentRef + '. No token entered the worker.'
            : 'The harness created local agent ' + step.agentRef + '. No live login was used.',
        ],
        ['Permission', 'A local owner signed a test grant. The wallet verifies it before signing.'],
        ['Budget', amount(step.balance) + ' available, ' + step.perCallLimit + ' USDC per call.'],
      ];
    case 'discover':
      return [
        ['Endpoint', 'The host calls one seller MCP server. INITE Billing exposes both invoice tools.'],
        [
          'Discovery',
          'MCP ' +
            step.version +
            ' · ' +
            step.server +
            ' · client supports ' +
            step.supported.join(', ') +
            '. Shared method ' +
            step.supported.filter(method => step.accepted.includes(method)).join(', ') +
            '.',
        ],
        [
          'Extension',
          'ai.inite/paid-calls is an INITE draft. MCP defines server/discover and tools/list. Each request declares its version and capabilities.',
        ],
        [
          'Catalogue',
          'Billing adds the price at tools[]._meta["ai.inite/paid-calls"].price. Both tools require ' +
            step.required.join(', ') +
            '.',
        ],
        ...step.tools.map(row => [row.name, amount(row.price.amount) + ' per lookup · ' + row.description]),
        [
          'Gateway',
          'Discovery is optional. Every request stands on its own. Declaring wallet support grants no permission to spend.',
        ],
      ];
    case 'unpaid':
      return [
        [
          'MCP core',
          'params.arguments goes to the tool. params._meta carries version, clientInfo and clientCapabilities for this request.',
        ],
        [
          'Extensions',
          'The client lists x402 under clientCapabilities.extensions["ai.inite/paid-calls"]. Only a later paid request supplies _meta["x402/payment"].',
        ],
        [
          'Request',
          '#' +
            step.request.id +
            ' carries the tool name, invoice ID and the same capability sent with server/discover.',
        ],
        ['Refusal', step.resultType + ' · isError = true · ' + step.reason + ' · no execution.'],
        [
          'Draft',
          'The seller’s MCP server returns the x402 PaymentRequired object in structuredContent and as JSON in content[0].text. Billing supplies the signed terms in result._meta["ai.inite/paid-calls"].',
        ],
        ['Fallback', 'A text error alone cannot authorize payment. The host requires a structured offer.'],
        ['Next', 'Step 4 verifies the signed x402 terms in this response. No second request is sent.'],
      ];
    case 'offer':
      return [
        ['Capability', 'The host supports ' + step.advertised.join(', ') + '. It has not signed a payment.'],
        [
          'Challenge',
          '#' + step.rpcId + ' · ' + step.reason + ' · selected method ' + step.option.method + '.',
        ],
        [
          'Selection',
          step.option.method +
            ' ' +
            step.option.scheme +
            ' on ' +
            step.option.network +
            ' for ' +
            amount(step.terms.amount) +
            '.',
        ],
        [
          'Trust',
          'Check the seller signature, tool, arguments, recipient and price before asking the wallet.',
        ],
        ...quoteInputs(step),
      ];
    case 'authorize':
      return [
        [
          'JSON-RPC id',
          'Matches one response to one request. It changes at retry and is never used to identify the purchase.',
        ],
        [
          'operationKey',
          'The host adds 16 random bytes in hex to call_. A retry reuses the key. A second purchase gets a fresh key, even for the same quote.',
        ],
        [
          'HTTP',
          'Idempotency-Key is an HTTP request header for APIs such as checkout. No HTTP header travels over this local MCP connection.',
        ],
        [
          'Budget',
          'The test wallet policy from step 1 sets the host limit of ' +
            step.perCallLimit +
            ' USDC. The seller’s quote sets max.amount and authorization.value to ' +
            amount(step.amount) +
            '.',
        ],
        [
          'Quote expiry',
          step.validUntil ?? 'No validUntil in the signed terms. The token still has a deadline.',
        ],
        [
          'Authorization',
          'EIP-3009 signs the wallet address, quoted payee and amount, time window and nonce. validBefore = ' +
            step.validBefore +
            ' is exclusive.',
        ],
        [
          'One purchase',
          'The host saves operationKey with termsHash before sending. The wallet copies it to params._meta["x402/payment"].extensions["payment-identifier"].info.id. It identifies this purchase even when the JSON-RPC id changes.',
        ],
        [
          'Binding',
          'Nonce = SHA-256(JCS({operationKey, termsHash})). Change the key or quote and the original signed nonce no longer matches.',
        ],
        ['Delivery', 'The wallet returns the authorization locally. The seller has not received it yet.'],
      ];
    case 'reject':
      return [
        ['Seller code', 'INITE Billing · src/adapters/crypto/x402/protocol.ts → checkAuthorization()'],
        [
          'Condition',
          'authorization.value must equal the exact lookup fee in USDC subunits. A mismatch stops the call before forwarding.',
        ],
        ['Original', amount(step.required) + ' authorized once by the wallet.'],
        ['Copy', 'Request #' + step.rpcId + ' changes only the value to ' + amount(step.offered) + '.'],
        ['Observed', step.reason + '. Wallet balance stays at ' + amount(step.balance) + '.'],
      ];
    case 'execute':
      return [
        [
          'params._meta',
          'ai.inite/paid-calls carries operationKey, termsHash, max and binding. x402/payment contains authorization and payment-identifier.info.id.',
        ],
        ['Tool metadata', step.metadata.join(', ')],
        [
          'At the seller',
          'Request #' + step.rpcId + ' contains the original authorization for ' + amount(step.amount) + '.',
        ],
        [
          'Internal call',
          'The payment credential is removed. The invoice process receives ' +
            step.args.invoiceId +
            ' over stdio.',
        ],
        [
          'At the host',
          'Still waiting for reply #' + step.rpcId + '. The next screen continues this request.',
        ],
      ];
    case 'settle':
      return [
        [
          'result._meta',
          'x402/payment-response records settlement. ai.inite/paid-calls carries the signed receipt including resultHash and operationKey.',
        ],
        [
          'Hash boundary',
          'The receipt cannot be inside its own hash. Exclude those two members only, retaining the tool’s serverInfo. See /inspect 20.',
        ],
        [
          'Observer',
          'The server recorded ' +
            short(step.tx) +
            ' and a signed receipt. The JSON below is the intercepted reply.',
        ],
        [
          'Buyer',
          'The in-process transport raised ' +
            step.timeout +
            ' for #' +
            step.rpcId +
            '. No result or receipt reached the buyer.',
        ],
        [
          'Recovery',
          'Restore operationKey and look up the original outcome before considering any new purchase.',
        ],
      ];
    case 'recover':
      return [
        [
          'Key location',
          'The tool takes invoiceId. Its purchase key is metadata. The lookup takes the key itself, so it moves to params.operationKey.',
        ],
        [
          'FSIG #20',
          'The generic proposal places operationKey under params._meta["io.github.kingyewchoo/call-outcome"] on tools/call. INITE already carries it in paid-calls. We use that value directly.',
        ],
        [
          'Search scope',
          step.observation.checkedAt +
            ' · ' +
            step.observation.source +
            ' · ' +
            step.observation.window.kind +
            '. Billing checked the current record for this buyer, seller and key. A complete read cannot rule out a delayed write.',
        ],
        [
          'Lookup envelope',
          'outcome and replayed belong to the reply to get-outcome. Adding another extension to savedResult._meta after signing changes resultHash.',
        ],
        [
          'Method',
          'FSIG #20 / #22 proposal. The host sends get-outcome to the same Billing gateway it discovered in step 2.',
        ],
        [
          'Checkpoint',
          'Client ' +
            step.savedBy +
            ' saved operationKey and termsHash before sending #' +
            step.previousId +
            '. Process ' +
            step.restoredBy +
            ' restored them.',
        ],
        [
          'Lookup',
          'Same buyer and seller, same operationKey. Request #' +
            step.rpcId +
            ' carries no payment, nonce or tool arguments. See /mcp 9.',
        ],
        [
          'Seller',
          'Read the settled call and its saved answer using the stored call fingerprint. No tool call or transfer.',
        ],
        [
          'Buyer',
          'Verify the receipt signature, compare its operationKey and termsHash with the checkpoint, then hash the answer.',
        ],
        ['Observer', 'Compare the original receipt bytes, transaction and wallet balance against step 8.'],
      ];
    case 'replayAfterReprice':
      return [
        [
          'Identity',
          '#' + step.previousId + ' → #' + step.rpcId + ' · same arguments, purchase key, payer and nonce.',
        ],
        [
          'Price',
          'A new call costs ' +
            amount(step.newPrice) +
            '. The earlier fee stays ' +
            amount(step.amount) +
            '.',
        ],
        [
          'Receipt',
          'The original signature bytes and transaction match. The wallet still holds ' +
            amount(step.balance) +
            '.',
        ],
      ];
    case 'nonce':
      return [
        ['Seller code', 'INITE Billing · src/mcp/mcp-x402-calls.ts → begin()'],
        [
          'Order',
          'The new key misses the stored purchase. Billing compares the signed nonce with the one derived for this key before forwarding.',
        ],
        ['Signed nonce', step.nonce],
        ['New input', JSON.stringify({ operationKey: step.newKey, termsHash: step.hash })],
        ['Required', step.required],
        [
          'Changed',
          'ai.inite/paid-calls.operationKey and x402/payment.extensions.payment-identifier.info.id carry the new key.',
        ],
        [
          'Kept',
          'The entire signed payment payload, tool, arguments, payee and price are identical to step 9.',
        ],
        ['Derivation', 'SHA-256 of canonical JSON containing the new key and the original termsHash.'],
        ['Server', step.detail],
      ];
    case 'toolSwap':
      return [
        ...quoteComparison(step),
        [
          'Prices',
          step.tool +
            ' costs ' +
            amount(step.amount) +
            '. Quote #' +
            step.quoteId +
            ' confirms ' +
            step.alternate +
            ' costs ' +
            amount(step.alternateAmount) +
            '.',
        ],
        [
          'Changed',
          'tools/call #' + step.rpcId + ' · params.name only. The new quote is never signed by the wallet.',
        ],
        ['Unchanged', JSON.stringify(step.args) + ' · same payee, asset, limit and signed payment.'],
        ['Key', step.operationKey],
        ['Nonce', step.nonce],
        ['Seller code', 'INITE Billing · mcp-x402-calls.ts → begin() → again()'],
        [
          'Lookup',
          'Billing finds the purchase by caller and key. It compares the call fingerprints before returning any stored answer.',
        ],
        ['Stored', step.stored],
        ['Recomputed', step.attempted],
        ['Server', step.detail],
        ['Wallet', amount(step.balance) + ' left. No new transfer.'],
      ];
    case 'reprice':
      return [
        ...quoteComparison(step),
        ['Buyer', 'Already holds the recovered receipt for ' + amount(step.old) + '.'],
        [
          'Probe',
          'A separate unpaid call #' + step.rpcId + ' requests a new quote for ' + step.args.invoiceId + '.',
        ],
        [
          'Effect',
          'The new fee is ' +
            amount(step.current) +
            '. The gateway returned terms without executing another lookup.',
        ],
      ];
    case 'verify':
      return [
        ['Verified', step.checks.join(' · ')],
        [
          '1 · Result',
          'Start with savedResult, excluding the outer outcome and replayed flags. Drop only ai.inite/paid-calls and x402/payment-response from its _meta. Drop _meta itself only if empty.',
        ],
        [
          '2 · Keep',
          step.keptMeta.join(', ') + ' belongs to the original tool response. Its value is signed.',
        ],
        ['3 · Hash input', step.hashInput],
        ['4 · SHA-256', step.resultHash + ' · matches the receipt'],
        [
          '5 · Wrong placement',
          'Add io.github.kingyewchoo/call-outcome to savedResult._meta on a copy. SHA-256 becomes ' +
            step.misplacedHash +
            ' · rejected. No request sent.',
        ],
        [
          'Trust',
          'The seller key comes from the test DID document. The receipt commits to the returned data.',
        ],
        [
          'Settlement',
          step.chainVerified
            ? 'Anvil logs confirm this transfer and nonce on the local fork.'
            : 'Simulation only. There is no on-chain confirmation for this run.',
        ],
        ['Export', 'Use /save recovered.json to verify the original buyer evidence separately.'],
      ];
    default:
      return [];
  }
}

export function walkthrough(step, paint) {
  if (!step.counts && !step.metric) return [];
  const index = timeline.indexOf(step.name);
  const next = timeline[index + 1];
  return [
    paint('1;36', '  Reading this exchange'),
    ...observations(step).map(([label, text]) => '  ' + paint('1', label.padEnd(14)) + text),
    '  ' +
      paint(
        '2',
        '/ru ' + (index + 1) + '   ·   ' + (next ? 'Next  /step ' + (index + 2) : 'End of purchase'),
      ),
    '',
  ];
}
