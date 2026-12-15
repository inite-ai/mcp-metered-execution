import assert from 'node:assert/strict';
import { paid } from './protocol.mjs';

// The transport is in-process. Inject a timeout only on the return path
// after the gateway has produced a settled, signed reply. The capture belongs
// to the observer. It is deliberately absent from the error seen by the host.
export function dropFirstReply(dispatch) {
  let captured;
  async function send(request) {
    const response = await dispatch(request);
    const statement = response.result?._meta?.[paid];
    if (
      captured ||
      !statement?.settlement?.transaction ||
      statement.settlement.status ||
      !statement.receipt?.signature ||
      statement.replayed !== false
    )
      return response;
    captured = response;
    throw Object.assign(Error('Simulated reply timeout'), { code: 'ETIMEDOUT' });
  }
  return {
    send,
    get captured() {
      return captured;
    },
  };
}

// The buyer knows only the request and transport. A payment refusal or a
// different transport failure must never trigger this recovery path.
export async function buyerAttempt({ request, send }, meta) {
  const purchase = request(meta);
  try {
    const response = await send(purchase);
    return { purchase, response };
  } catch (error) {
    if (error.code !== 'ETIMEDOUT') throw error;
    const retry = async () => {
      const repeated = request(meta);
      return { repeated, reply: await send(repeated) };
    };
    return { purchase, timeout: error.code, retry };
  }
}

export async function loseReply({ dispatch, request }, meta) {
  const transport = dropFirstReply(dispatch);
  const host = await buyerAttempt({ request, send: transport.send }, meta);
  assert.ok(host.retry && transport.captured, 'Expected a timeout after a settled purchase');
  return { host, first: transport.captured };
}
