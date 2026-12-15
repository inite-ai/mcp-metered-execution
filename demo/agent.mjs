// A self-agent authenticates with its own P-256 key. It cannot act as the
// user of /login. Registration publishes only the public key in the DID.
import { localCheck } from './requests.mjs';
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { SignJWT, calculateJwkThumbprint } from 'jose';
import { authJSON, issuer, walletURL, configDir, verifiedSession } from './auth.mjs';

const kid = 'paid-calls';
function publicJwk(key) {
  return { ...createPublicKey(key).export({ format: 'jwk' }), kid };
}

async function credentials({ register, dir }) {
  const path = join(dir, 'agent.json');
  try {
    const info = await stat(path);
    if (!info.isFile() || (process.platform !== 'win32' && info.mode & 0o077))
      throw Error('Agent key requires a private file (0600).');
    const record = JSON.parse(await readFile(path, 'utf8'));
    if (!/^dcr_[a-f0-9]{32}$/.test(record.clientId)) throw Error('Invalid agent registration.');
    return { clientId: record.clientId, key: createPrivateKey(record.pem) };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!register) throw Error('No saved agent. /agent register publishes a DID and opens its wallet.');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const { privateKey: key } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { client_id: clientId } = await authJSON('/v1/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'INITE Paid Calls Agent',
      grant_types: ['client_credentials'],
      token_endpoint_auth_method: 'private_key_jwt',
      jwks: { keys: [publicJwk(key)] },
    }),
  });
  if (!/^dcr_[a-f0-9]{32}$/.test(clientId)) throw Error('Unexpected agent registration.');
  const pem = key.export({ format: 'pem', type: 'pkcs8' });
  await writeFile(path, JSON.stringify({ clientId, pem }), { flag: 'wx', mode: 0o600 });
  return { clientId, key };
}

export async function agentLogin({ register = false, dir = configDir, signal = undefined } = {}) {
  const { clientId, key } = await credentials({ register, dir });
  signal?.throwIfAborted();
  const assertion = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid })
    .setIssuer(clientId)
    .setSubject(clientId)
    .setAudience(issuer + '/v1/oauth/token')
    .setIssuedAt()
    .setExpirationTime('60s')
    .setJti(randomUUID())
    .sign(key);
  const { access_token: token } = await authJSON('/v1/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      audience: walletURL,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: assertion,
    }),
  });
  const session = await verifiedSession(token, { clientId, self: true });
  const doc = await authJSON('/agents/' + clientId + '/did.json');
  const id = session.identity.agent;
  const method = doc.verificationMethod?.find(m => m.id === id + '#' + kid && m.controller === id);
  if (
    doc.id !== id ||
    !method ||
    !doc.authentication?.includes(method.id) ||
    (await calculateJwkThumbprint(method.publicKeyJwk)) !== (await calculateJwkThumbprint(publicJwk(key)))
  )
    throw Error('Agent DID does not authorize this key.');
  localCheck('Verify DID key', {
    send: 'controller · authentication · JWK thumbprint',
    why: 'Confirm the token subject published the local signing key.',
    result: 'P-256 public key matches the DID document',
  });
  return session;
}
