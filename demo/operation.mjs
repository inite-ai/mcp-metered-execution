import { randomBytes } from 'node:crypto';
import { clientKey, declared, versionKey, capabilitiesKey, revision, outcomeExtension } from './protocol.mjs';

export const newOperationKey = () => 'call_' + randomBytes(16).toString('hex');
export { outcomeExtension };
export const outcomeMethod = 'io.github.kingyewchoo/get-outcome';
export const outcomeMetadata = {
  [versionKey]: revision,
  [clientKey]: declared[clientKey],
  [capabilitiesKey]: { extensions: { [outcomeExtension]: {} } },
};
export const lookupParams = operationKey => ({ operationKey, _meta: structuredClone(outcomeMetadata) });

// The seller checked one current record. Even a completed read cannot
// establish the absence of older writes, pending work or future commits.
export function checkObservation(result, key) {
  const row = result.observation;
  if (
    row?.source !== 'retained-paid-calls' ||
    row.window?.kind !== 'current-record' ||
    row.window.operationKey !== key ||
    typeof row.exhausted !== 'boolean' ||
    typeof row.checkedAt !== 'string' ||
    !Number.isFinite(Date.parse(row.checkedAt))
  )
    throw Error('Invalid lookup scope. Check the pinned Billing version.');
  if (result.outcome !== 'unknown' && (result.outcome !== 'occurred' || !row.exhausted))
    throw Error('Unsupported outcome for the current record');
  return row;
}

// Keep the server's exact coverage independent of the live reply object.
// A missing observation stays unspecified. Local request times cannot fill it.
export function saveObservation(reply) {
  return structuredClone(reply.observation);
}

export function matchOperation(receipt, saved) {
  if (receipt.termsHash !== saved.termsHash || receipt.operationKey !== saved.operationKey)
    throw Error('Operation mismatch');
}

// The caller supplies the unresolved checkpoint for this intent, regardless
// of the latest offer. Only a separate approval can reach the signer.
// A timeout or an unknown lookup leaves the caller's checkpoint intact.
export async function routePurchase({ unresolved, offer, approvedTermsHash }, { lookup, sign }) {
  if (unresolved) return lookup(unresolved.operationKey);
  if (!approvedTermsHash || approvedTermsHash !== offer.hash) throw Error('Fresh approval required');
  return sign(offer);
}
