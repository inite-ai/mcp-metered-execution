// Public native client. No client secret, bearer token or browser response
// is written to the project, command history, transcript or worker IPC.
import { beginRequest, localCheck } from './requests.mjs';
import { randomBytes, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createLocalJWKSet, jwtVerify } from 'jose';

export const issuer = 'https://auth-api.inite.ai';
export const walletURL = 'https://billing.inite.ai/mcp/wallet';
const callback = 'http://127.0.0.1/callback';
const random = () => randomBytes(32).toString('base64url');

export const configDir = join(homedir(), '.config', 'inite', 'paid-calls');
export async function authJSON(path, options = {}) {
  const grant = options.body instanceof URLSearchParams ? options.body.get('grant_type') : null;
  const self = grant === 'client_credentials';
  const descriptions = {
    '/v1/oauth/register': [
      'Register client',
      'Create an identity for later sign-ins.',
      typeof options.body === 'string' && JSON.parse(options.body).jwks
        ? 'P-256 public JWK · private_key_jwt'
        : 'Loopback callback · authorization_code · wallet:pay',
      'Public client ID returned',
    ],
    '/v1/oauth/token': [
      'Get wallet access',
      self
        ? 'Prove control of the agent key to INITE Auth.'
        : 'Exchange the authorization code using the PKCE verifier.',
      self
        ? 'client_credentials · ES256 assertion hidden · aud ' + walletURL
        : 'authorization_code · code and verifier hidden',
      'Token received · bearer value hidden',
    ],
    '/.well-known/jwks.json': [
      'Get issuer keys',
      'Find the public key needed to verify the access token.',
      'No credentials',
      'Issuer signing keys received',
    ],
  };
  const [title, why, send, reply] = descriptions[path] ?? [
    'Resolve agent DID',
    'Check which public key the agent published.',
    'No credentials',
    'DID document received',
  ];
  const finish = beginRequest({
    title: 'Auth · ' + title,
    why,
    send,
    route: (options.method ?? 'GET') + ' ' + issuer + path,
  });
  let status;
  try {
    const res = await fetch(issuer + path, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    status = res.status;
    if (!res.ok) throw Error('INITE Auth ' + path + ' returned HTTP ' + status);
    const body = await res.json();
    finish(status, reply);
    return body;
  } catch (error) {
    finish(status ?? 'STOP', status ? 'Failed to obtain a valid response' : 'Network error or timeout');
    throw error;
  }
}

// A stable public client ID preserves the same agent across logins.
// Losing it would register a new agent and require a new wallet approval.
async function registration() {
  const dir = configDir;
  const path = join(dir, 'client-id');
  try {
    const saved = await readFile(path, 'utf8');
    if (/^dcr_[a-f0-9]{32}$/.test(saved)) return saved;
    throw Error('Invalid INITE public client ID');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const client = await authJSON('/v1/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'INITE MCP Paid Calls',
      token_endpoint_auth_method: 'none',
      redirect_uris: [callback],
      grant_types: ['authorization_code'],
      scope: 'wallet:pay',
    }),
  });
  if (!/^dcr_[a-f0-9]{32}$/.test(client.client_id) || !client.scope?.split(' ').includes('wallet:pay'))
    throw Error('INITE Auth did not register wallet access.');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(path, client.client_id, { flag: 'wx', mode: 0o600 });
  return client.client_id;
}

export function challenge(clientId, redirect) {
  const verifier = random();
  const state = random();
  // Use Auth's first-party browser route so /authorize and /consent
  // see the same session cookie. Tokens and JWKS use the API issuer.
  const url = new URL('/v1/oauth/authorize', 'https://auth.inite.ai');
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    resource: walletURL,
    scope: 'wallet:pay',
    prompt: 'login',
    acr_values: 'phr',
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }).toString();
  return { verifier, state, url };
}

export function readCallback(url, state) {
  const p = url.searchParams;
  const single = name => (p.getAll(name).length === 1 ? p.get(name) : null);
  if (url.pathname !== '/callback' || single('state') !== state || single('iss') !== issuer) return;
  if (p.has('error')) return { denied: true };
  const code = single('code');
  if (code) return { code };
}

function openBrowser(url) {
  const [bin, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]];
  const child = spawn(bin, args, { stdio: 'ignore', shell: false });
  child.on('error', () => {}); // The short local sign-in link works without a desktop.
  child.unref();
}

// Only a loopback URL is displayed. The launch URL redirects the browser to
// Auth. Unrelated requests cannot consume the one-time callback.
async function authorize(clientId, { signal, progress }) {
  const server = createServer();
  const launch = '/start/' + random();
  try {
    signal.throwIfAborted();
    server.listen({ port: 0, host: '127.0.0.1', signal });
    await once(server, 'listening', { signal });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('Loopback listener unavailable');
    const origin = 'http://127.0.0.1:' + addr.port;
    const redirect = origin + '/callback';
    const { url, state, verifier } = challenge(clientId, redirect);
    const received = once(server, 'authorized', { signal });
    let used = false;
    server.on('request', (req, res) => {
      res.setHeader('cache-control', 'no-store');
      res.setHeader('referrer-policy', 'no-referrer');
      res.setHeader('content-type', 'text/plain; charset=utf-8');
      const path = req.url ?? '';
      if (
        used ||
        req.method !== 'GET' ||
        req.headers.host !== '127.0.0.1:' + addr.port ||
        !path.startsWith('/') ||
        path.startsWith('//')
      )
        return res.writeHead(400).end();
      if (path === launch) return res.writeHead(302, { location: url.href }).end();
      const returned = readCallback(new URL(origin + path), state);
      if (!returned)
        return res
          .writeHead(400)
          .end('Invalid OAuth reply. Cancel with Esc in the console and retry /login.');
      used = true;
      res.end('Return to MCP Paid Calls to see the authorization result.');
      server.emit('authorized', returned);
    });
    progress('Sign in with your existing passkey, then approve wallet:pay.\n' + origin + launch);
    const finish = beginRequest({
      title: 'Auth · Browser consent',
      route: 'Browser → ' + url.origin + url.pathname,
      send: 'wallet:pay · PKCE S256 · Passkey · ' + walletURL,
      why: 'Ask the owner to delegate wallet access. Only the callback is visible here.',
    });
    openBrowser(origin + launch);
    const [result] = await received.catch(error => {
      finish('STOP', 'No valid callback received');
      if (signal.aborted)
        throw Error(
          'No code received. Retry /login with Passkey. Password or OTP alone cannot approve wallet access.',
        );
      throw error;
    });
    finish(
      result.denied ? 'DENIED' : 'OK',
      result.denied ? 'Consent declined' : 'Issuer and state matched · code hidden',
    );
    if (result.denied) throw Error('INITE Auth consent declined.');
    return { code: result.code, redirect, verifier };
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

export async function verifyGrant(token, { keys, clientId, self = false }) {
  const { payload } = await jwtVerify(token, createLocalJWKSet(keys), {
    issuer,
    audience: walletURL,
    algorithms: ['RS256'],
    requiredClaims: ['exp', 'sub', 'client_id'],
  });
  if (
    payload.client_id !== clientId ||
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    /\p{Cc}/u.test(payload.sub)
  )
    throw Error('Invalid INITE identity.');
  if (self) {
    if ('act' in payload || payload.sub !== 'did:web:auth-api.inite.ai:agents:' + clientId)
      throw Error('Invalid self-agent token.');
    return { agent: payload.sub, owner: null, expires: payload.exp * 1000 };
  }
  const actor = payload.act;
  const grant =
    String(payload.scope ?? '')
      .split(' ')
      .includes('wallet:pay') ||
    (Array.isArray(payload.authorization_details) &&
      payload.authorization_details.some(g => g?.type === 'inite_wallet'));
  if (
    !grant ||
    !actor ||
    typeof actor !== 'object' ||
    !('client_id' in actor) ||
    actor.client_id !== clientId ||
    !('sub' in actor) ||
    typeof actor.sub !== 'string' ||
    !/^did:web:auth-api\.inite\.ai:agents:[\w-]+$/.test(actor.sub)
  )
    throw Error('Invalid wallet delegation.');
  return { agent: actor.sub, owner: payload.sub, expires: payload.exp * 1000 };
}

export async function login({ signal, progress }) {
  const clientId = await registration();
  signal?.throwIfAborted();
  const stop = AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(180000)]);
  const { code, redirect, verifier } = await authorize(clientId, { signal: stop, progress });
  stop.throwIfAborted();
  const { access_token: token } = await authJSON('/v1/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: redirect,
      code_verifier: verifier,
    }),
  });
  return verifiedSession(token, { clientId, self: false });
}
export async function verifiedSession(token, { clientId, self }) {
  const identity = await verifyGrant(token, {
    clientId,
    self,
    keys: await authJSON('/.well-known/jwks.json'),
  });
  localCheck('Verify access token', {
    send: 'RS256 · issuer · audience · expiry · client_id',
    why: 'Reject a token for another service or identity.',
    result: (self ? 'Verified sub ' : 'Verified act.sub ') + identity.agent,
  });
  return { identity, authorization: () => 'Bearer ' + token };
}
