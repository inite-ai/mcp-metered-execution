import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPair, exportJWK, SignJWT, jwtVerify, importJWK } from 'jose';
import { challenge, issuer, walletURL, readCallback, verifyGrant } from './auth.mjs';
import { agentLogin } from './agent.mjs';
import { requestJournal } from './requests.mjs';
import { authSession } from './auth-session.mjs';
import { readWallet, accountScreen } from './services.mjs';
import { session } from './session.mjs';

const clientId = 'dcr_' + '1'.repeat(32);
const actor = 'did:web:auth-api.inite.ai:agents:agent-1';
const delegated = { sub: 'did:example:owner', scope: 'wallet:pay', act: { sub: actor, client_id: clientId } };
const { publicKey, privateKey } = await generateKeyPair('RS256');
const keys = { keys: [{ ...(await exportJWK(publicKey)), kid: 'test' }] };
const tokenFor = claims =>
  new SignJWT({
    iss: issuer,
    aud: walletURL,
    client_id: clientId,
    exp: Math.floor(Date.now() / 1000) + 120,
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .sign(privateKey);
const verify = async claims => verifyGrant(await tokenFor(claims), { keys, clientId });

test('fresh PKCE challenge and issuer-bound callback, with denial and duplicate-parameter handling', () => {
  const redirect = 'http://127.0.0.1:23456/callback';
  const { state, url, verifier } = challenge(clientId, redirect);
  assert.notEqual(state, challenge(clientId, redirect).state);
  assert.equal(url.searchParams.get('resource'), walletURL);
  assert.equal(url.searchParams.get('acr_values'), 'phr');
  assert.equal(url.searchParams.get('prompt'), 'login');
  assert.equal(
    url.searchParams.get('code_challenge'),
    createHash('sha256').update(verifier).digest('base64url'),
  );
  const reply = new URL(redirect);
  reply.search = new URLSearchParams({ state, iss: issuer, code: 'once' }).toString();
  assert.deepEqual(readCallback(reply, state), { code: 'once' });
  assert.equal(readCallback(reply, 'wrong'), undefined);
  reply.searchParams.append('code', 'twice');
  assert.equal(readCallback(reply, state), undefined);
  reply.searchParams.delete('code');
  reply.searchParams.set('error', 'access_denied');
  assert.deepEqual(readCallback(reply, state), { denied: true });
  reply.searchParams.set('iss', 'https://example.org');
  assert.equal(readCallback(reply, state), undefined);
});

test('the delegated identity requires an active wallet grant for this client, issuer, audience and actor', async () => {
  assert.equal((await verify(delegated)).agent, actor);
  for (const update of [
    { iss: 'wrong' },
    { aud: 'wrong' },
    { scope: '' },
    { exp: 1 },
    { act: undefined },
    { client_id: 'wrong' },
    { act: { ...delegated.act, sub: 'did:example:other' } },
    { act: { ...delegated.act, client_id: 'foreign' } },
  ])
    await assert.rejects(verify({ ...delegated, ...update }));
});

test('self-agent registers only a public key and proves ownership to the issuer, matching its DID', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const id = 'did:web:auth-api.inite.ai:agents:' + clientId;
  let key,
    registrations = 0;
  const jtis = new Set();
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    switch (url) {
      case issuer + '/v1/oauth/register':
        registrations++;
        key = JSON.parse(init.body).jwks.keys[0];
        assert.equal(key.d, undefined);
        return Response.json({ client_id: clientId });
      case issuer + '/v1/oauth/token': {
        assert.equal(init.body.get('audience'), walletURL);
        const { payload } = await jwtVerify(
          init.body.get('client_assertion'),
          await importJWK(key, 'ES256'),
          { algorithms: ['ES256'], issuer: clientId, subject: clientId, audience: url },
        );
        jtis.add(payload.jti);
        return Response.json({ access_token: await tokenFor({ sub: id }) });
      }
      case issuer + '/.well-known/jwks.json':
        return Response.json(keys);
      case issuer + '/agents/' + clientId + '/did.json':
        return Response.json({
          id,
          authentication: [id + '#' + key.kid],
          verificationMethod: [{ id: id + '#' + key.kid, controller: id, publicKeyJwk: key }],
        });
      default:
        throw Error('Unknown URL');
    }
  });
  await assert.rejects(agentLogin({ dir }), /register/);
  for (const register of [true, false]) {
    const result = await agentLogin({ dir, register });
    assert.equal(result.identity.agent, id);
    assert.equal(result.identity.owner, null);
    assert.ok(!JSON.stringify(result).includes('Bearer'));
  }
  assert.equal(registrations, 1);
  assert.equal(jtis.size, 2);
  if (process.platform !== 'win32') assert.equal((await stat(join(dir, 'agent.json'))).mode & 0o777, 0o600);
});

test('MCP exposes the verified identity and reads a pending wallet without sending any payment', async t => {
  const identity = await verify(delegated);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(String(url), walletURL);
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-only');
    if (init.method === 'GET') return new Response(null, { status: 405 });
    const { id, method, params } = JSON.parse(init.body);
    const result = value => Response.json({ id, jsonrpc: '2.0', result: value });
    switch (method) {
      case 'initialize':
        return result({
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'wallet', version: '1' },
        });
      case 'notifications/initialized':
        return new Response(null, { status: 202 });
      case 'tools/list':
        return result({ tools: [{ name: 'wallet_balance', inputSchema: { type: 'object' } }] });
      case 'tools/call':
        calls.push(params.name);
        return result({
          content: [],
          structuredContent: {
            address: '0x' + '3'.repeat(40),
            asset: 'USDC',
            network: 'Base (eip155:8453)',
            status: 'pending',
            balance: '2.15',
            limits: 'Limits: 0.05 a payment · 1 a day · 5 a month',
            qrSvg: 'hidden',
            payments: ['private'],
          },
        });
      default:
        throw Error('Unexpected method');
    }
  });
  const profile = await authSession(identity);
  const journal = requestJournal({ paint: (_style, value) => value, refresh: undefined });
  const card = await journal.run(() => readWallet({ identity, authorization: () => 'Bearer test-only' }));
  const details = journal.details(undefined);
  for (const event of [
    'initialize',
    'notifications/initialized',
    'tools/list',
    'tools/call',
    'wallet_balance({})',
    '2.15 USDC',
  ])
    assert.ok(details.includes(event), event);
  assert.doesNotMatch(details, /test-only|Bearer|private|hidden-token|qrSvg/);
  assert.deepEqual(calls, ['wallet_balance']);
  assert.equal(card.balance, '2.15');
  assert.equal(card.cap, '0.05');
  const output = accountScreen(profile, { card, paint: (_style, text) => text, count: 1 });
  assert.match(output, /pending/);
  assert.match(output, /2.15 USDC/);
  assert.doesNotMatch(output, /Bearer|private|hidden/);
});

test('lost browser callback never locks the editor and a stale attempt cannot restore a session', async () => {
  const attempts = [];
  const identity = await verify(delegated);
  let reference;
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const app = session({
    refresh: () => {},
    loadAccount: async () => ({
      login: ({ signal }) => {
        const deferred = Promise.withResolvers();
        attempts.push({ ...deferred, signal });
        return deferred.promise;
      },
      authSession,
      accountScreen,
      readWallet: async () => undefined,
    }),
    run: async (_signal, subject) => {
      reference = subject;
      return { steps: [{ name: 'session' }] };
    },
  });
  await app.execute('/login');
  await tick();
  assert.equal(app.pending, true);
  await app.execute('/help');
  assert.match(app.screen(79), /Commands/);
  await app.execute('/login');
  await tick();
  assert.equal(attempts[0].signal.aborted, true);
  attempts[0].resolve({ identity });
  attempts[1].reject(Error('Consent denied'));
  await tick();
  assert.equal(app.pending, false);
  assert.equal(app.signedIn, false);
  assert.match(app.screen(79), /Consent denied/);
  await app.execute('/login');
  await tick();
  await app.execute('/cancel');
  assert.ok(attempts[2].signal.aborted);
  await app.execute('/login');
  await tick();
  attempts[3].resolve({ identity });
  await tick();
  assert.ok(app.signedIn);
  await app.execute('/demo');
  assert.equal(reference, (await authSession(identity)).reference);
  await app.execute('/logout');
  assert.equal(app.signedIn, false);
  assert.doesNotMatch(app.screen(79), /agent-1/);
});
