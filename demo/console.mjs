import { createInterface, emitKeypressEvents } from 'node:readline';
import { present } from './tui/pacing.mjs';
import { session } from './session.mjs';
import { commandAt, mouseOff, mouseOn, MouseReports } from './tui/mouse.mjs';
import { MessageViewer } from './tui/messages.mjs';
import { CommandInput } from './tui/input.mjs';
import { diffFrame, inputWidth, terminalView, Transcript } from './tui/layout.mjs';

const { stdin, stdout } = process;
const tty = stdin.isTTY && stdout.isTTY && process.env.TERM !== 'dumb';
const color = tty && !process.env.NO_COLOR;
const controller = new AbortController();
async function plain() {
  const app = session({ signal: controller.signal, progress: message => console.error(message) });
  const reader = createInterface({ input: stdin, crlfDelay: Infinity });
  console.log(app.screen(96));
  for await (const line of reader) {
    if (!line.trim() && app.view === 'home') continue;
    try {
      if (!(await app.execute(line))) break;
      console.log(app.notice || app.screen(96));
      if (app.failed) process.exitCode = 1;
    } catch (error) {
      console.error('Error: ' + error.message);
      process.exitCode = 1;
    }
  }
}

function interactive() {
  const app = session({
    color,
    signal: controller.signal,
    refresh: redraw,
    present: playStep,
    progress: report,
  });
  const light = Number(process.env.COLORFGBG?.split(';').at(-1)) >= 7;
  const layout = terminalView({ color, light });
  const input = new CommandInput();
  const transcript = new Transcript();
  const mouse = new MouseReports();
  let tracking = false;
  const state = {
    app,
    transcript,
    editor: input.editor,
    busy: false,
    failure: '',
    progress: '',
    preview: '',
    cue: undefined,
    viewer: undefined,
  };
  let frame;
  let closed = false;

  function redraw() {
    if (closed || input.pasting) return;
    const next = layout({ ...state, matches: input.matches, choice: input.choice }, [
      stdout.columns || 80,
      stdout.rows || 24,
    ]);
    const active = [
      'trace',
      'steps',
      'check',
      'inspect',
      'roles',
      'account',
      'requests',
      'exchange',
    ].includes(app.view);
    if (active !== tracking) stdout.write(active ? mouseOn : mouseOff);
    tracking = active;
    stdout.write(diffFrame(frame, next));
    frame = next;
  }

  let pause;
  async function playStep(step) {
    pause = new AbortController();
    const signal = AbortSignal.any([controller.signal, pause.signal]);
    transcript.offset = 0;
    try {
      await present(step, {
        color,
        signal,
        draw(preview, cue) {
          state.cue = cue;
          state.preview = preview;
          redraw();
        },
      });
    } finally {
      pause = undefined;
      state.preview = '';
      state.cue = undefined;
    }
  }
  function report(message) {
    state.progress = message;
    redraw();
  }

  function resize() {
    frame = undefined;
    redraw();
  }

  function stop() {
    if (closed) return;
    closed = true;
    controller.abort();
    stdin.off('keypress', keypress);
    stdout.off('resize', resize);
    stdin.setRawMode(false);
    stdin.pause();
    if (tracking) stdout.write(mouseOff);
    stdout.write('\x1b[?2004l\x1b[0m\x1b[?25h\x1b[?1049l');
  }

  async function submit(line, { fromEditor = true } = {}) {
    state.busy = true;
    state.progress = '';
    const last = ['account', 'requests', 'exchange'].includes(app.view) ? '' : frame.current;
    const timer = setTimeout(redraw, 75);
    try {
      if (!(await app.execute(line))) return stop();
      if ((app.view === 'home' && !app.notice) || app.view === 'account') transcript.clear();
      else if (!app.notice && last) transcript.push(last);
      if (fromEditor) input.editor.commit();
      transcript.offset = 0;
    } catch (error) {
      state.failure = error.message.replace(/\p{Cc}/gu, ' ');
    } finally {
      clearTimeout(timer);
      state.busy = false;
      redraw();
    }
  }

  function showMessage(packet = undefined) {
    if (state.viewer) state.viewer.select(packet);
    else state.viewer = new MessageViewer(app.slide, packet);
    redraw();
  }

  function closeMessage() {
    state.viewer = undefined;
    redraw();
  }

  /** @param {import('./tui/mouse.mjs').MouseEvent} event */
  function pointer(event) {
    if (state.busy || !frame || !tracking) return;
    if (event.type === 'wheel') {
      if (state.viewer) state.viewer.scroll(event.lines);
      else if (!frame.slide) transcript.offset += event.lines;
      redraw();
    }
    if (event.type === 'click') {
      const command = commandAt(frame.links, event.point);
      if (!command) return;
      if (command === 'close') return closeMessage();
      if (command === 'packet:default') return showMessage();
      if (command.startsWith('packet:')) return showMessage(Number(command.slice(7)));
      state.failure = '';
      void submit(command, { fromEditor: false });
    }
  }

  function keypress(_text, key) {
    const event = !input.pasting && mouse.read(key.sequence);
    if (event) return pointer(event);
    if (state.viewer) {
      if (key.ctrl && ['c', 'd'].includes(key.name)) return stop();
      if (['space', 'escape', 'return'].includes(key.name)) return closeMessage();
      state.viewer.key(key.name);
      return redraw();
    }
    if (key.name === 'escape' && app.pending && !input.pasting && !input.editor.text) {
      app.cancel();
      return;
    }
    if (state.busy) {
      if (key.name === 'return' || key.name === 'escape') pause?.abort();
      if (key.ctrl && key.name === 'c') stop();
      return;
    }
    state.failure = '';
    if (
      key.name === 'escape' &&
      ['inspect', 'roles', 'requests', 'exchange'].includes(app.view) &&
      !input.editor.text &&
      !input.pasting
    )
      return void submit('/back', { fromEditor: false });
    if (frame?.slide && !input.pasting && !key.ctrl && !key.meta && !key.shift) {
      if (key.name === 'space') {
        if (frame.links.some(link => link[3] === 'packet:default')) showMessage();
        return;
      }
      if (key.name === 'end') return void submit('/step ' + app.slide.total, { fromEditor: false });
      if (key.name === 'left') return void submit('/back', { fromEditor: false });
      if (key.name === 'right') return void submit('/next', { fromEditor: false });
    }
    const action = input.handle(key, inputWidth(stdout.columns || 80));
    switch (action?.type) {
      case 'quit':
        return stop();
      case 'submit':
        return void submit(action.line);
      case 'scroll':
        transcript.page(action.direction);
        break;
      case 'top':
        transcript.offset = 0;
        break;
    }
    redraw();
  }

  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.on('keypress', keypress);
  stdout.on('resize', resize);
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.once('exit', stop);
  // Alternate screen protects the shell's scrollback. Bracketed paste keeps
  // pasted text out of the command dispatcher until a deliberate Enter.
  stdout.write('\x1b[?1049h\x1b[?2004h');
  redraw();
}

if (tty) interactive();
else await plain();
