import { requestJournal, localCheck } from './requests.mjs';
import { prepareBilling } from './runtime.mjs';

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
