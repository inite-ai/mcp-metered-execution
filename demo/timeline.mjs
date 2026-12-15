import { challengeNames } from './tamper.mjs';
// Both ends of the worker boundary load this contract independently.
// An already running terminal can have an older contract than a new worker.
export const timeline = /** @type {const} */ ([
  'session',
  'discover',
  'unpaid',
  'offer',
  'authorize',
  'reject',
  'execute',
  'settle',
  'recover',
  'nonce',
  'toolSwap',
  'reprice',
  'replayAfterReprice',
  ...challengeNames,
  'verify',
]);
export const traceVersion = 'v15/' + timeline.join('/');
export const incompatible = 'Demo changed while this console was open. Restart with npm start.';

export function validateTrace(trace) {
  if (
    trace?.version !== traceVersion ||
    !Array.isArray(trace.steps) ||
    trace.steps.length !== timeline.length ||
    timeline.some((name, index) => trace.steps[index]?.name !== name)
  )
    throw Error(incompatible);
  return trace;
}
