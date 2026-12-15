import { amount, short } from './exchanges.mjs';
import { requestJournal, localCheck } from './requests.mjs';
import { cases, scenarioIds, suite } from './scenarios.mjs';
import { prepareBilling } from './runtime.mjs';

const status = result =>
  !result ? '—' : !result.ok ? 'FAIL' : result.source === 'Model' ? 'MODEL OK' : 'PASS';

function toolComparison(swap, paint) {
  return [
    '',
    paint('1;36', '  Same invoice, key, nonce and signed payment'),
    '  Paid       ' + swap.tool.padEnd(19) + amount(swap.amount),
    '  Attempt    ' + swap.alternate.padEnd(19) + amount(swap.alternateAmount),
    '  Billing    ' + paint('1;31', swap.code + ' · ' + swap.reason),
    '  Reason     ' + swap.detail,
    '  Balance    ' + amount(swap.balance) + ' after both requests',
    '',
  ];
}

export function scenarioPanel({ paint, progress, signal }) {
  const results = new Map();
  let selected = 0;
  let failures = false;
  const title = text => paint('1;36', text);
  async function run(selection) {
    const ids = scenarioIds(selection);
    if (ids.includes(13)) prepareBilling();
    const batch = await suite(selection, { signal, progress });
    for (const result of batch) results.set(result.id, result);
    selected = ids.length === 1 ? ids[0] : 0;
    failures = false;
    return batch.every(result => result.ok);
  }
  function select(command, arg) {
    if (command === 'case') {
      const ids = scenarioIds(arg);
      if (ids.length !== 1) throw Error('Use /case N.');
      selected = ids[0];
    } else {
      failures = command === 'failures';
      selected = 0;
    }
  }
  function screen() {
    if (selected) {
      const [name, source, expected] = cases[selected - 1];
      const result = results.get(selected);
      const edit = result?.edit;
      return [
        title('  ' + selected + '  ' + name + '   ·   ' + source),
        '',
        '  Expected   ' + expected,
        '  Observed   ' + (result?.observed ?? 'Not run yet'),
        '  Status     ' + status(result),
        ...(result?.recovery
          ? [
              '',
              title('  Saved before payment · one-use proof model'),
              '  operationKey     ' + result.recovery.request.operationKey,
              '  Lookup           ' + result.recovery.lookupRequest.method,
              '  Same receipt     occurred · answer available → unavailable',
            ]
          : []),
        ...(edit
          ? [
              '',
              title('  Historical Base export · forecast(Lisbon) · offline copy'),
              '  Edit       ' + edit.field,
              '  Original   ' + paint('32', short(edit.before)),
              '  Changed    ' + paint('31', short(edit.after)),
              '  Keep       Signed ' + edit.reference,
              '  Expected   ' + paint('32', short(edit.expected)),
              '  Rebuilt    ' + paint('31', short(edit.actual)),
              '  The altered data no longer matches the seller’s signature.',
            ]
          : []),
        ...(result?.comparison ? toolComparison(result.comparison, paint) : []),
        ...(source === 'Model' ? ['  Draft model only. No deployed rail or MPP service.'] : []),
        ...(result?.counts ? ['  Counters   ' + JSON.stringify(result.counts)] : []),
        ...(result?.tx ? ['  Tx         ' + result.tx] : []),
        ...(result?.resultHash ? ['  Result     ' + result.resultHash] : []),
        ...(result?.sources
          ? [
              '  Sources    ' + result.sources.join(' + '),
              '',
              ...result.checks.map((c, i) => '  ' + (i + 1) + '  ' + c),
            ]
          : []),
        '',
        '  /coverage     /run ' + selected + '     /failures',
      ].join('\n');
    }
    const modelCount = cases.filter(([, source]) => source === 'Model').length;
    const records = [...results.values()];
    const ok = records.filter(r => r.ok && r.source !== 'Model').length;
    const models = records.filter(r => r.ok && r.source === 'Model').length;
    const failed = records.filter(r => !r.ok).length;
    const lines = cases.flatMap(([name, source], i) => {
      const r = results.get(i + 1);
      if (failures && r?.ok !== false) return [];
      return [
        '  ' +
          String(i + 1).padStart(2) +
          '  ' +
          name.padEnd(31) +
          source.padEnd(12) +
          paint(!r ? '2' : !r.ok ? '31' : source === 'Model' ? '33' : '32', r ? status(r) : 'NOT RUN'),
      ];
    });
    return [
      title(
        '  ' +
          (failures ? 'Failed scenarios' : 'Scenario coverage') +
          '   ·   ' +
          ok +
          '/' +
          (cases.length - modelCount) +
          ' checks   ' +
          models +
          '/' +
          modelCount +
          ' models   ' +
          failed +
          ' failed',
      ),
      '',
      ...(lines.length
        ? lines
        : ['  No failures recorded. ' + records.length + ' of ' + cases.length + ' run.']),
      '',
      '  /run N   /run all   /case N   /run 13 rpc',
      '  Model = proposed behavior only. Billing runs use local test funds.',
    ].join('\n');
  }
  return { run, screen, select };
}

async function accountServices() {
  prepareBilling();
  const [auth, services, agent, adapter] = await Promise.all([
    import('./auth.mjs'),
    import('./services.mjs'),
    import('./agent.mjs'),
    import('./auth-session.mjs'),
  ]);
  return { login: auth.login, agentLogin: agent.agentLogin, authSession: adapter.authSession, ...services };
}

// A consent failure on the provider's page need not redirect to localhost.
// Keep the command line alive and let only the latest attempt update it.
export function accountPanel({ signal, refresh, paint, load = accountServices }) {
  const journal = requestJournal({ paint, refresh });
  let grant, card, services, identity;
  let pending;
  let message = '';
  function clear() {
    grant = card = identity = undefined;
    journal.reset();
  }
  function active() {
    if (grant && grant.identity.expires <= Date.now()) {
      clear();
      message = 'Session expired. Sign in again.';
    }
    return Boolean(grant);
  }
  function cancel() {
    if (!pending) return;
    journal.stop();
    pending.abort();
    pending = undefined;
    message = 'Cancelled. The previous browser link is closed.';
    refresh?.();
  }
  async function perform(attempt, { command, arg }) {
    const stop = signal ? AbortSignal.any([signal, attempt.signal]) : attempt.signal;
    function progress(text) {
      if (!stop.aborted) {
        message = text;
        refresh?.();
      }
    }
    try {
      if (command !== 'wallet') {
        progress(
          command === 'login' ? 'Preparing INITE Auth…' : 'INITE Auth · P-256 key → token → DID verification',
        );
        services = await load();
        stop.throwIfAborted();
        const session =
          command === 'login'
            ? await services.login({ signal: stop, progress })
            : await services.agentLogin({ register: arg === 'register', signal: stop });
        stop.throwIfAborted();
        const info = await services.authSession(session.identity);
        stop.throwIfAborted();
        grant = session;
        identity = info;
        message = '';
      }
      progress('Billing MCP → ' + (identity.owner ? 'wallet_balance' : 'wallet'));
      const result = await services.readWallet(grant, stop);
      stop.throwIfAborted();
      card = result;
      message = '';
    } catch (error) {
      if (stop.aborted) return;
      message = String(error.message)
        .replace(/\p{Cc}/gu, ' ')
        .slice(0, 220);
      localCheck('Operation failed', {
        send: command,
        why: 'Stop here because the previous operation did not complete.',
        result: message,
        failed: true,
      });
      if (!refresh) throw error;
    } finally {
      if (pending === attempt) {
        pending = undefined;
        refresh?.();
      }
    }
  }
  async function execute(command, arg = '') {
    if (command === 'whoami') return;
    if (command === 'cancel') {
      cancel();
      return;
    }
    if (command === 'wallet') {
      if (!active()) throw Error('Sign in with /login or /agent first.');
    }
    cancel();
    if (command !== 'wallet') clear();
    message = '';
    if (command === 'logout') return;
    card = undefined;
    pending = new AbortController();
    const task = journal.run(() => perform(pending, { command, arg }));
    if (!refresh) await task;
  }
  function screen() {
    const body = active()
      ? services.accountScreen(identity, { card, paint, count: journal.count })
      : [
          '  INITE Auth   /   ' + (pending ? 'Waiting for authorization' : 'Signed out'),
          '',
          '  /agent             Sign in with the saved key and read Base USDC.',
          '  /agent register    Publish a DID and open its wallet on first use.',
          '  /login             Delegate your personal wallet with a Passkey.',
          '  /demo              Start with a disposable test wallet.',
        ].join('\n');
    const help = pending ? '\n\n  Esc or /cancel to stop. /login restarts the browser flow.' : '';
    return body + (message ? '\n\n  ' + message.replaceAll('\n', '\n  ') : '') + help;
  }
  return {
    execute,
    journal,
    screen,
    active,
    cancel,
    get busy() {
      return Boolean(pending);
    },
    subject: () => (active() ? identity.reference : undefined),
  };
}
