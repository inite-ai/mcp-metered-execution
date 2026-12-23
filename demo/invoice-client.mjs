import { fileURLToPath } from 'node:url';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

// Relay the actual envelopes from Billing. A second high-level SDK client
// here would create its own handshake and renumber every forwarded call.
export async function openLedger({ drafts = false, upgraded = false } = {}) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      fileURLToPath(new URL('./invoice-server.mjs', import.meta.url)),
      ...(drafts ? ['--drafts'] : []),
      ...(upgraded ? ['--upgraded'] : []),
    ],
  });
  const pending = new Map();
  transport.onmessage = message => {
    if ('id' in message) pending.get(message.id)?.resolve(message);
  };
  transport.onerror = error => {
    for (const entry of pending.values()) entry.reject(error);
  };
  transport.onclose = () => transport.onerror?.(Error('Invoice server disconnected'));
  await transport.start();

  async function forward(message) {
    if (message.params?._meta && 'x402/payment' in message.params._meta)
      throw Error('Payment must not reach the tool');
    if (!('id' in message)) return transport.send(message);
    if (pending.has(message.id)) throw Error('Duplicate in-flight RPC id');
    const entry = Promise.withResolvers();
    pending.set(message.id, entry);
    const timeout = setTimeout(() => entry.reject(Error('Invoice MCP timeout')), 10000);
    try {
      transport.send(message).catch(entry.reject);
      return await entry.promise;
    } finally {
      clearTimeout(timeout);
      pending.delete(message.id);
    }
  }
  return { forward, close: () => transport.close() };
}
