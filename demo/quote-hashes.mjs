import { createHash } from 'node:crypto';
import { canonical } from '../verify/paid-call.mjs';

// The arguments exclude the tool name, request ID and transport metadata.
// The seller signs a digest of the complete terms, including the prefixed
// argument digest. Never regenerate a seller's termsId when verifying a copy.
const digest = input => createHash('sha256').update(input, 'utf8').digest('hex');

export function quoteHashes(args, terms) {
  const argumentsInput = canonical(args);
  const termsInput = canonical(terms);
  return {
    argumentsInput,
    argumentsHash: 'sha256:' + digest(argumentsInput),
    termsInput,
    termsHash: digest(termsInput),
  };
}

export function changedFields(original, current) {
  const names = new Set([...Object.keys(original), ...Object.keys(current)]);
  return [...names].filter(key => original[key] !== current[key]).sort();
}

// A fresh seller quote and an edited export are different experiments.
// Compare the actual offers, including any seller-generated fields.
export function compareQuotes(original, current) {
  return {
    argumentsHash: current.terms.argumentsHash,
    sameArguments: original.terms.argumentsHash === current.terms.argumentsHash,
    changed: changedFields(original.terms, current.terms),
    oldId: original.terms.termsId,
    newId: current.terms.termsId,
    oldHash: original.hash,
    newHash: current.hash,
  };
}

export function quoteInputs({ args, terms }) {
  const hashes = quoteHashes(args, terms);
  const { termsId, ...body } = terms;
  const bodyInput = canonical(body);
  const bodyDigest = digest(bodyInput);
  return [
    ['Hash rule', 'H(x) = lowercase hex of SHA-256 over UTF-8 bytes of JCS(x), RFC 8785.'],
    ['1  Arguments', hashes.argumentsInput],
    ['argumentsHash', hashes.argumentsHash],
    ['2  Terms body', bodyInput],
    ['Body digest', bodyDigest],
    ['Billing ID', 't- plus the first 16 hex digits of the body digest → ' + termsId],
    ['3  Full terms', hashes.termsInput],
    ['termsHash', hashes.termsHash],
    ['Compare', 'The host checks argumentsHash against the terms and termsHash against the signed offer.'],
  ];
}
