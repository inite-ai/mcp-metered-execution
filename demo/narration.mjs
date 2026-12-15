import { forChallenges } from './tamper.mjs';
/**
 * @typedef {import('./trace.mjs').Steps} Steps
 * @typedef {[title:string,what:string,why:string,check:string]} Commentary
 */
// Keep the narration independent of the captured data. The timeline and the
// detail view can describe a step without re-running it or reading credentials.
/** @type {Record<keyof Steps, Commentary>} */
export const commentary = {
  session: [
    'Check agent access and test funds',
    'How much is due on INV-1042? The agent needs one read-only lookup.',
    'Only the lookup can cost money here. The invoice stays unpaid.',
    'Local access granted. The live wallet is outside this demo.',
  ],
  discover: [
    'Discover tools and prices',
    'params._meta declares x402 support. It authorizes no payment.',
    'MCP defines tool discovery. INITE’s paid-calls draft adds prices.',
    'The seller sets the fee in Billing credits. USDC terms come next.',
  ],
  unpaid: [
    'Call without authorizing payment',
    'The host requests the balance. It sends no signature or limit.',
    'params._meta carries MCP version and capabilities, no payment.',
    'The tool did not run. The same reply contains the signed offer.',
  ],
  offer: [
    'Verify the signed offer',
    'Read the signed quote in result._meta["ai.inite/paid-calls"].',
    'The seller signs termsHash. It covers the price and argumentsHash.',
    'Both hashes match. Seller signature valid. Open Details for JSON.',
  ],
  authorize: [
    'Sign once · no transfer yet',
    'RPC id pairs messages. Save operationKey + termsHash per purchase.',
    'Nonce = SHA-256(JCS({operationKey, termsHash})).',
    'Original kept. Next we deliberately lower the amount on a copy.',
  ],
  reject: [
    'Test a smaller amount on a copy',
    'The harness edits the amount but keeps the original signature.',
    'The server must reject a fee below the quote before running the tool.',
    'No charge. Next send the intact original without signing again.',
  ],
  execute: [
    'Run once · payment authorized',
    'params._meta["ai.inite/paid-calls"].operationKey tracks the purchase.',
    'Billing strips x402/payment before the tool sees the request.',
    'No transfer yet. The reply to this same request comes next.',
  ],
  settle: [
    'Fee charged · reply lost',
    'result._meta carries the x402 settlement and signed receipt.',
    'We drop the reply after settlement. The host sees only a timeout.',
    'Host kept operationKey + termsHash. Look up the missing answer.',
  ],
  recover: [
    'Recover by operationKey · FSIG proposal',
    'New RPC id, same purchase key. No payment proof is sent.',
    'The key is now the lookup input. _meta declares lookup support.',
    'Same receipt and transaction. No new charge or tool execution.',
  ],
  nonce: [
    'Reuse a signature for a new purchase?',
    'Change operationKey in both fields. Keep the signed payment.',
    'Both hashes stay the same. A new key changes the required nonce.',
    'REJECTED before execution. One lookup and one transfer in total.',
  ],
  toolSwap: [
    'Same price, different tool',
    'Try to use the balance payment to check the invoice status.',
    'New quote changes tool and termsId. The retry keeps the old terms.',
    'No status lookup, no cached answer and no second transfer.',
  ],
  reprice: [
    'Test a new price after recovery',
    'The operator raises the fee. A separate probe asks for a quote.',
    'The buyer already has the receipt. Only new purchases cost more.',
    'The probe spent nothing. Next retry the original purchase again.',
  ],
  replayAfterReprice: [
    'Retry after the price increase',
    'The host repeats the original request with the old authorization.',
    'The server looks up the saved purchase before applying new prices.',
    'Lookup and replay returned the same receipt. One charge total.',
  ],
  ...forChallenges(spec => /** @type {Commentary} */ ([spec.title, spec.what, spec.why, spec.outcome])),
  verify: [
    'Verify the recovered purchase',
    'Verify the original offer, recovered answer and signed receipt.',
    'Hash the tool result without the two payment fields in _meta.',
    'One charge. /inspect 20 shows the exact _meta hash comparison.',
  ],
  base: [
    'Verify a separate Base purchase',
    'The verifier checks a real purchase against saved Base logs offline.',
    'The logs show payment. The signed receipt links it to the answer.',
    'Changing the city, payee or answer fails verification. No live RPC.',
  ],
};
