import { views, guide } from './views.mjs';
import { parseCommand, page } from './commands.mjs';
import { playback } from './playback.mjs';
export { commands, suggestions } from './commands.mjs';
import { accountPanel } from './panels.mjs';
import { scenarioPanel } from './cases/panel.mjs';
import { purchase, runWorker } from './purchase.mjs';
import { evidence } from './evidence.mjs';
import { palette } from './screens.mjs';

/** @param {{color?: boolean, run?: typeof purchase, signal?: AbortSignal,refresh?:()=>void, present?:(step:import('./trace.mjs').Step)=>Promise<void>,loadAccount?:()=>Promise<any>,progress?:(message:string)=>void}} [options] */
export function session(options = {}) {
  const { color = false, run = purchase, signal } = options;
  const paint = palette(color);
  const progress = options.progress ?? (() => {});
  const account = accountPanel({ paint, signal, refresh: options.refresh, load: options.loadAccount });
  const scenarios = scenarioPanel({ paint, signal, progress });
  let detailed = false;
  let failed = false;
  let view = 'home';
  const player = playback();
  let snapshot;
  let section = 0;
  let notice = '';
  let inspection;
  let requestIndex;
  let requestOrigin = 'account';
  let showingRoles = false;
  const notes = [];
  const renderer = views({ color, account, scenarios, notes });

  function current() {
    if (view === 'check') return snapshot;
    if (view === 'trace') return player.current;
  }

  async function startPurchase(mode) {
    const fork = mode === 'fork';
    progress(fork ? 'Starting local Base fork · read-only upstream' : 'Running paid MCP call locally');
    const subject = account.subject();
    const next = fork ? await runWorker({ mode, subject }, signal) : await run(signal, subject);
    player.load(next);
    detailed = false;
    view = 'trace';
    await options.present?.(player.current);
  }

  async function move(delta) {
    if (view === 'scenarios' && scenarios.move(delta)) return;
    if (view === 'guide') {
      section = Math.max(0, section + delta);
      if (section === guide.length) view = 'home';
    } else if (view === 'trace') {
      if (!player.move(delta)) view = 'home';
      else if (delta > 0) await options.present?.(player.current);
    } else view = player.active ? 'trace' : 'home';
  }

  function inspect(command, arg) {
    if (command === 'inspect' && !arg && ['account', 'requests'].includes(view)) {
      requestOrigin = view;
      requestIndex = undefined;
      view = 'exchange';
      return;
    }
    const step = player.inspect(arg, current());
    if (!step) throw Error('Open a step or use /inspect N.');
    const json = command === 'mcp';
    if (json && !step.wire) throw Error('No MCP exchange on this step. Try /mcp 3 for the unpaid request.');
    if (command === 'ru' && step.name === 'base') throw Error('Для пояснений к демо откройте /demo.');
    inspection = { step, json, russian: command === 'ru' };
  }

  // A return key dismisses only the top layer, keeping the underlying
  // selection and scroll destination intact.
  function handleOverlay(command) {
    if (command === 'roles') {
      showingRoles = true;
      return true;
    }
    const returning = ['back', 'b', 'next'].includes(command);
    if (showingRoles) {
      showingRoles = false;
      if (returning) return true;
    }
    if (inspection && returning) {
      inspection = undefined;
      return true;
    }
    if (command !== 'inspect' && command !== 'save') inspection = undefined;
    if (returning && ['requests', 'exchange'].includes(view)) {
      view = view === 'exchange' ? requestOrigin : 'account';
      return true;
    }
    return false;
  }

  async function execute(line) {
    notice = '';
    failed = false;
    const home = view === 'home' && !showingRoles && !inspection;
    const { command, arg } = parseCommand(line, home ? (account.active() ? 'wallet' : 'agent') : 'next');
    if (handleOverlay(command)) return true;
    switch (command) {
      case 'requests':
        view = 'requests';
        break;
      case 'request':
        requestIndex = page(arg, account.journal.count);
        requestOrigin = 'requests';
        view = 'exchange';
        break;
      case 'agent':
      case 'cancel':
      case 'login':
      case 'wallet':
      case 'whoami':
      case 'logout':
        view = 'account';
        await account.execute(command, arg);
        break;
      case 'proposals':
      case 'scenarios':
      case 'coverage':
      case 'limits':
      case 'failures':
      case 'case':
        scenarios.select(command, arg);
        view = 'scenarios';
        break;
      case 'run':
        failed = !(await scenarios.run(arg));
        view = 'scenarios';
        break;
      case 'note':
        if (!arg) throw Error('Type /note followed by your text.');
        notes.push(arg);
        notice = 'Note ' + notes.length + ' added to this session.';
        break;
      case 'notes':
        view = 'notes';
        break;
      case 'trace':
        player.recorded();
        detailed = view !== 'trace' || !detailed;
        view = 'trace';
        break;
      case 'recovery':
        player.select(String(player.recorded().steps.findIndex(step => step.name === 'recover') + 1));
        view = 'trace';
        break;
      case 'fork':
      case 'demo':
        await startPurchase(command);
        break;
      case 'check':
        snapshot = { name: 'base', ...(await evidence()) };
        view = 'check';
        break;
      case 'guide':
        section = page(arg || '1', guide.length);
        view = 'guide';
        break;
      case 'help':
      case 'clear':
        view = command === 'clear' ? 'home' : 'help';
        break;
      case 'exit':
      case 'q':
        return false;
      case 'next':
      case 'back':
      case 'b':
        await move(command === 'next' ? 1 : -1);
        break;
      case 'ru':
      case 'mcp':
      case 'inspect':
        inspect(command, arg);
        break;
      case 'step':
        player.select(arg);
        view = 'trace';
        break;
      case 'steps':
        player.recorded();
        view = 'steps';
        break;
      case 'save': {
        const file = arg || 'recovered.json';
        player.save(file);
        notice = 'Saved recovered simulation bundle to ' + file;
        break;
      }
      default:
        throw Error('Unknown command. Type / for the menu.');
    }
    return true;
  }

  return {
    execute,
    cancel: account.cancel,
    get pending() {
      return account.busy;
    },
    get failed() {
      return failed;
    },
    get signedIn() {
      return account.active();
    },
    get view() {
      if (showingRoles) return 'roles';
      return inspection ? 'inspect' : view;
    },
    get notice() {
      return notice;
    },
    get slide() {
      if (detailed || view !== 'trace' || inspection || showingRoles) return;
      const { trace, index } = player.selection;
      return { step: player.current, index, total: trace.steps.length };
    },
    get outline() {
      if (view !== 'trace' || inspection || showingRoles) return undefined;
      const { trace, index } = player.selection;
      return { names: trace.steps.map(step => step.name), index };
    },
    stepList: width => renderer.stepList(width, player.selection),
    get hasMcp() {
      return Boolean(current()?.wire);
    },
    requestList: account.journal.list,
    screen: (width, height = 20) =>
      renderer.content(width, {
        height,
        view,
        section,
        ...player.selection,
        current: current(),
        snapshot,
        inspection,
        showingRoles,
        requestIndex,
      }),
    hint() {
      if (showingRoles || inspection) return 'Enter  return';
      if (view === 'home') return account.active() ? 'Enter  refresh /wallet' : 'Enter  sign in as agent';
      if (view === 'scenarios') return scenarios.hint();
      if (view === 'trace' || view === 'guide') return 'Enter  next   b  back';
      return 'Enter  return';
    },
  };
}
