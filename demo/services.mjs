import { billingFetch, localCheck } from './requests.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { issuer, walletURL } from './auth.mjs';

const short = value => value.slice(0, 10) + '…' + value.slice(-6);
const number = value =>
  typeof value === 'string' && /^\d{1,40}(?:\.\d{1,6})?$/.test(value) ? value : 'unknown';

// Whitelist fields. A wallet card can also contain payment history, links,
// arbitrary prose and an SVG. None belong in the terminal transcript.
export function walletCard(response) {
  if (response.isError) throw Error('Billing refused the wallet request. Check wallet setup in INITE ID.');
  const data = response.structuredContent ?? JSON.parse(response.content?.[0]?.text ?? '{}');
  if (
    data.asset !== 'USDC' ||
    !/^0x[\da-f]{40}$/i.test(data.address) ||
    !['eip155:8453', 'Base (eip155:8453)'].includes(data.network)
  )
    throw Error('Unexpected wallet response.');
  const limits =
    typeof data.limits === 'string'
      ? data.limits.match(/^Limits: ([\d.]+) a payment · ([\d.]+) a day · ([\d.]+) a month$/)
      : null;
  return {
    address: short(data.address),
    custody: ['own', 'inite'].includes(data.custody) ? data.custody : 'unknown',
    balance: number(data.balance),
    status: ['active', 'pending', 'revoked'].includes(data.status) ? data.status : 'unknown',
    cap: number(limits?.[1] ?? data.limits?.perPayment),
    today: number(data.left?.today),
    month: number(data.left?.month),
  };
}

export async function readWallet(session, signal = undefined) {
  if (!session || session.identity.expires <= Date.now()) throw Error('Sign in with /login first.');
  const tool = session.identity.owner ? 'wallet_balance' : 'wallet';
  const client = new Client({ name: 'inite-paid-calls', version: '1.0.0' });
  // Only this fixed URL may receive the token. Never follow redirects.
  const transport = new StreamableHTTPClientTransport(new URL(walletURL), {
    requestInit: { headers: { Authorization: session.authorization() }, redirect: 'error' },
    fetch: (url, init) => {
      if (String(url) !== walletURL) throw Error('Unexpected wallet destination');
      return billingFetch(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.any([init.signal, signal, AbortSignal.timeout(15000)].filter(Boolean)),
      });
    },
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    if (!tools.some(t => t.name === tool)) throw Error('Wallet tool unavailable');
    localCheck('Select wallet tool', {
      send: 'tools/list · ' + tools.length + ' tools',
      why: 'The identity determines which wallet the server can show.',
      result:
        'Found ' + tool + ' for ' + (session.identity.owner ? 'personal delegation' : 'this self-agent'),
    });
    const response = await client.callTool({ name: tool, arguments: {} });
    const card = walletCard(response);
    localCheck('Read wallet result', {
      send: 'structuredContent · ' + tool,
      why: 'Check the network and asset before displaying the balance.',
      result:
        card.address +
        ' · ' +
        card.balance +
        ' USDC · Base · ' +
        (session.identity.owner ? card.status : 'custody ' + card.custody),
    });
    return card;
  } catch {
    throw Error('Billing wallet unavailable. Run /wallet to retry or sign in again.');
  } finally {
    await client.close().catch(() => {});
  }
}

export function accountScreen({ agent, owner, expires, reference }, { card, paint, count }) {
  const heading = text => paint('1;36', '  ' + text);
  const field = (label, value) => '    ' + paint('2', label.padEnd(13)) + value;
  const ok = text => paint('1;32', text);
  const command = text => paint('1;36', text);
  const lines = [
    heading('INITE Auth') +
      '    ' +
      ok(owner ? 'Verified delegation' : 'Verified self-agent') +
      '    ' +
      paint('2', 'Ref ' + reference),
    '  ' +
      (owner
        ? 'Auth confirms the owner delegated wallet access.'
        : 'The agent signed with its P-256 key. The public DID key matches.'),
    '',
    field('Issuer', paint('36', issuer)),
    field('Agent DID', paint('35', agent)),
    field(
      'Grant',
      paint('1', owner ? 'wallet:pay' : 'client_credentials') +
        paint('2', '   until ' + new Date(expires).toISOString()),
    ),
    field(
      'Local MCP',
      paint('1', 'auth_session') + '   ' + (owner ? 'Owner ' + short(owner) : 'No user session required'),
    ),
    '',
    heading('INITE Billing') + '    ' + paint('1;33', 'BASE MAINNET') + '    ' + paint('2', 'LIVE'),
    field('MCP', paint('36', walletURL)),
    field('tools/call', paint('1', owner ? 'wallet_balance({})' : 'wallet({})')),
  ];
  if (card) {
    const status = owner
      ? card.status
      : card.custody === 'own'
        ? 'Agent holds the key'
        : 'Custody ' + card.custody;
    lines.push(
      field('Wallet', paint('35', card.address) + '   ' + paint('2', status)),
      field('Balance', paint('1;33', card.balance + ' USDC')),
    );
    if (owner)
      lines.push(
        field('Limits', card.cap + ' per call · ' + card.today + ' today · ' + card.month + ' this month'),
      );
    if (card.status === 'pending')
      lines.push(paint('33', '  Pending approval at https://auth.inite.ai/account#inite-wallet'));
  }
  return [
    ...lines,
    '',
    '  ' +
      command('/requests') +
      '  ' +
      count +
      ' events    ' +
      command('/wallet') +
      '  refresh    ' +
      command('/logout') +
      '  disconnect',
    paint('2', '  /demo and /fork use separate disposable test wallets.'),
  ].join('\n');
}
