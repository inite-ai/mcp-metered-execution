import { clientKey, declared, versionKey, capabilitiesKey, revision, outcomeExtension } from './protocol.mjs';

export { outcomeExtension };
export const outcomeMethod = 'io.github.kingyewchoo/get-outcome';
export const outcomeMetadata = {
  [versionKey]: revision,
  [clientKey]: declared[clientKey],
  [capabilitiesKey]: { extensions: { [outcomeExtension]: {} } },
};
export const lookupParams = operationKey => ({ operationKey, _meta: structuredClone(outcomeMetadata) });

export function matchOperation(receipt, saved) {
  if (receipt.termsHash !== saved.termsHash || receipt.operationKey !== saved.operationKey)
    throw Error('Operation mismatch');
}
