// Local transport only. The Billing gateway owns the wire format and signatures.
import { capabilitiesKey, paid, revision, versionKey } from './protocol.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function envelopeError(meta) {
  const requested = meta?.[versionKey];
  if (typeof requested !== 'string' || !object(meta?.[capabilitiesKey]))
    return { code: -32602, message: 'Invalid params' };
  if (requested !== revision)
    return {
      code: -32022,
      message: 'Unsupported protocol version',
      data: { requested, supported: [revision] },
    };
  const extensions = meta[capabilitiesKey].extensions;
  if (extensions !== undefined && !object(extensions)) return { code: -32602, message: 'Invalid params' };
  if ((meta[paid] || meta['x402/payment']) && !object(extensions?.[paid])) {
    return {
      code: -32021,
      message: 'Missing required client capability',
      data: { requiredCapabilities: { extensions: { [paid]: {} } } },
    };
  }
}

export function sellerEndpoint({ service, server }, caller) {
  return async message => {
    const meta = message.params?._meta;
    const error = envelopeError(meta);
    if (error) return { jsonrpc: '2.0', id: message.id, error };
    const body = JSON.stringify(message);
    const raw = await service.handle(server.slug, caller, JSON.parse(body), body);
    return JSON.parse(raw.body);
  };
}
