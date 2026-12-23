import { paid } from './protocol.mjs';

// HTTP Problem Details and the optional tool diagnostic are distinct
// carriers. Only the HTTP response has a transport status.
export const problemMediaType = 'application/problem+json';

export function unavailableResponse() {
  return Response.json(
    {
      type: 'about:blank',
      title: 'Service Unavailable',
      status: 503,
      detail: 'The ledger could not be queried.',
    },
    { status: 503, headers: { 'Content-Type': problemMediaType } },
  );
}

export function isHttpProblem(response) {
  const type = response.headers?.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  return response.status >= 400 && type === problemMediaType;
}

// Optional seller profile. It adds diagnostics to a new, unsigned refusal
// before delivery. A signed tool answer or saved reply must travel unchanged.
export function describeRefusal(result) {
  const challenge = result?._meta?.[paid];
  if (
    result?.resultType !== 'complete' ||
    result.isError !== true ||
    challenge?.reason !== 'payment_required' ||
    challenge.receipt ||
    challenge.replayed ||
    challenge.charged ||
    result._meta['x402/payment-response'] ||
    !result.structuredContent ||
    result.structuredContent.problem
  )
    return result;
  const problem = {
    type: 'https://github.com/inite-ai/mcp-metered-execution/blob/main/seps/0000-paid-calls.md#refusal',
    title: 'Payment required',
    detail: 'Review the signed offer before authorizing this call.',
  };
  return { ...result, structuredContent: { ...result.structuredContent, problem } };
}
