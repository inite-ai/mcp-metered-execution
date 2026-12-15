import { forChallenges } from './tamper.mjs';
// These are roles in this example. INITE Billing implements both the
// buyer wallet and seller gateway. They use separate keys.
// In particular, the seller's signing key and the payee address serve
// different purposes even when one organization controls both.
const roles = {
  Host: 'The buyer’s MCP client keeps the request and purchase key.',
  Agent: 'Uses a signed test grant to request an invoice balance.',
  Wallet: 'INITE Billing checks limits. A test key signs for the payer.',
  Payer: 'Owns the account that funds the authorized transfer.',
  Seller: 'Offers the tool. Its DID document lists the public key.',
  Gateway: 'INITE Billing signs offers and receipts and saves results.',
  Payee: 'Receives USDC at the address the seller names in payTo.',
  Tool: 'Separate invoice MCP process. Reads the balance only.',
  Relayer: 'Submits the authorized transfer on behalf of the gateway.',
  Simulator: 'Stands in for Base during the local run. No real funds move.',
  Harness: 'Runs the test, counts calls and withholds the first reply.',
  Operator: 'Changes the local catalogue price for future purchases.',
  Probe: 'Requests a new price without authorizing a purchase.',
  Verifier: 'Checks the buyer’s receipt, terms and recovered answer.',
};

/**
 * @typedef {keyof typeof roles} Actor
 * @typedef {[actor: Actor, action: string]} Participation
 * @typedef {keyof import('./trace.mjs').Steps} StepName
 */

// Only active roles appear in the summary. Details also identify the
// parties represented by a gateway or wallet and the source of evidence.
/** @type {Record<StepName, {who: string, participants: Participation[]}>} */
const steps = {
  session: {
    who: 'Host opens a test wallet · INITE Billing wallet checks limits',
    participants: [
      ['Agent', 'Uses a login reference or a disposable local identity.'],
      ['Wallet', 'Uses a fresh local key and test USDC for this run.'],
    ],
  },
  discover: {
    who: 'Host → MCP server · one seller endpoint',
    participants: [
      ['Host', 'Declares support for x402 before learning which tools cost money.'],
      ['Tool', 'Lists invoice_balance and invoice_status. Both require invoiceId.'],
      ['Gateway', 'Adds a fixed price to each tool via the paid-calls draft.'],
    ],
  },
  unpaid: {
    who: 'Host → MCP server · no spending authorization',
    participants: [
      ['Host', 'Sends the invoice ID and capability. No authorization or payment.'],
      ['Gateway', 'Billing prices the call and signs the terms for the seller.'],
      ['Seller', 'Its MCP server returns PaymentRequired to the host.'],
      ['Tool', 'Has listed its schema. No invoice has been calculated yet.'],
    ],
  },
  reject: {
    who: 'Harness edits a copy · Host sends it · Seller gateway refuses',
    participants: [
      ['Harness', 'Changes the value on a copy without obtaining a new signature.'],
      ['Host', 'Sends the test copy and keeps the original authorization.'],
      ['Gateway', 'Compares the amount with the quote and refuses the call.'],
      ['Tool', 'Receives no request. The relayer submits no payment.'],
    ],
  },
  offer: {
    who: 'Host (buyer’s client) · INITE Billing (seller’s gateway)',
    participants: [
      ['Host', 'Checks the signed response from the previous step locally.'],
      ['Gateway', 'Already signed the quote and named the payee in step 3.'],
      ['Seller', 'Billing derives the seller DID from the MCP URL without Auth.'],
      ['Payee', 'Would receive the quoted USDC if the buyer approves.'],
    ],
  },
  authorize: {
    who: 'Host sets the cap · INITE Billing wallet signs for the payer',
    participants: [
      ['Agent', 'In delegated use, INITE Auth puts the agent DID in the token.'],
      ['Host', 'Supplies the quote, the spending cap and a new purchase key.'],
      ['Wallet', 'INITE Billing checks the cap. A local test key signs the amount.'],
      ['Payer', 'The payer address identifies the account funding the purchase.'],
      ['Payee', 'The signed authorization fixes the destination address.'],
    ],
  },
  execute: {
    who: 'Host → Paid MCP server · waiting for the result',
    participants: [
      ['Host', 'Sends the signed payment and the original tool arguments.'],
      ['Gateway', 'Checks authorization and removes x402/payment before forwarding.'],
      ['Tool', 'Gets the invoice ID. Returns the balance to the gateway.'],
    ],
  },
  settle: {
    who: 'Paid MCP server → ✕ → Host · reply lost after settlement',
    participants: [
      ['Relayer', 'Submits the authorized transfer for Billing.'],
      ['Simulator', 'Confirms the transfer from payer to payee in the local test.'],
      ['Gateway', 'Signs the receipt with the seller’s key and stores the answer.'],
      ['Harness', 'Intercepts the reply after settlement to simulate a timeout.'],
      ['Host', 'Still has the signed request. It has no receipt yet.'],
    ],
  },
  nonce: {
    who: 'Host → Paid MCP server · old signature for a new key',
    participants: [
      ['Harness', 'Replaces both copies of the purchase key in a new request.'],
      ['Host', 'Reuses the original wallet signature and quoted fee.'],
      ['Gateway', 'Derives the required nonce and rejects the mismatch.'],
    ],
  },
  toolSwap: {
    who: 'Host → Paid MCP server · same key, different tool',
    participants: [
      ['Host', 'Checks the status price and changes only the tool name in the retry.'],
      ['Gateway', 'Compares the call with the stored purchase before returning a result.'],
      ['Tool', 'The invoice_status handler never receives the rejected request.'],
    ],
  },
  reprice: {
    who: 'Operator changes price · Probe asks the seller gateway',
    participants: [
      ['Operator', 'Changes the catalogue while keeping the stored purchase intact.'],
      ['Probe', 'Asks for the same invoice balance without a payment credential.'],
      ['Gateway', 'Returns new terms for a future purchase. No tool runs.'],
    ],
  },
  recover: {
    who: 'Host → INITE Billing → stored answer',
    participants: [
      ['Host', 'Restores operationKey and termsHash. Sends only the key and MCP metadata.'],
      ['Gateway', 'Billing reads the saved answer for this seller, buyer and key.'],
      ['Harness', 'Checks receipt bytes and counts wallet, tool and relayer calls.'],
    ],
  },
  replayAfterReprice: {
    who: 'Host retries · Paid MCP server finds the earlier purchase',
    participants: [
      ['Host', 'Keeps the first receipt and repeats the original authorization.'],
      ['Gateway', 'Looks up the stored purchase despite the new catalogue price.'],
      ['Harness', 'Compares both recovered replies, balances and execution counts.'],
    ],
  },
  ...forChallenges(() => ({
    who: 'Test harness changes a copy · Buyer verifier checks it offline',
    participants: /** @type {Participation[]} */ ([
      ['Harness', 'Edits a fresh copy of the export. The seller receives nothing.'],
      ['Verifier', 'Checks the modified copy against the original seller key.'],
    ]),
  })),
  verify: {
    who: 'Buyer verifies the recovered invoice lookup locally',
    participants: [
      ['Host', 'Supplies the original signed offer and the recovered answer.'],
      ['Seller', 'Signed the offer and receipt with the same test key.'],
      ['Verifier', 'Recomputes the terms hash, nonce and result hash.'],
      ['Harness', 'Confirms one tool run and one transfer submission.'],
    ],
  },
  base: {
    who: 'Local verifier only · No INITE Billing or INITE Auth calls',
    participants: [
      ['Seller', 'Signed the saved offer and receipt. The bundle has its public key.'],
      ['Payer', 'Authorized the historical payment with a specific nonce.'],
      ['Payee', 'Received the payment at the address named in the offer.'],
      ['Verifier', 'Checks the saved evidence without contacting Base or the seller.'],
    ],
  },
};

/** @param {StepName} name */
export const participantsFor = name => steps[name];

/** @param {Array<[actor: string, duty: string]>} rows */
export function roleLines(rows, title) {
  return rows.map(([actor, duty]) => '  ' + title(actor.padEnd(11)) + duty);
}

/** @type {Array<[group: string, members: Actor[]]>} */
const groups = [
  ['Buyer  ·  INITE Billing wallet', ['Agent', 'Host', 'Wallet', 'Payer']],
  [
    'One seller endpoint  ·  INITE Billing gateway + internal Invoice MCP',
    ['Seller', 'Gateway', 'Tool', 'Payee'],
  ],
  ['Settlement in the local demo', ['Relayer', 'Simulator']],
  ['Test and offline verification', ['Harness', 'Operator', 'Probe', 'Verifier']],
];

export function roleGuide(paint) {
  return [
    paint('1', '  Who does what  ·  /demo runs INITE Billing code locally'),
    '  ' + paint('1', 'INITE Auth') + ' verifies /agent keys or delegates wallet:pay via /login.',
    ...groups.flatMap(([group, members]) => [
      paint('1;36', '  ' + group),
      ...members.map(actor => '    ' + paint('1', actor.padEnd(11)) + roles[actor]),
    ]),
  ].join('\n');
}
