import { palette } from './tui/theme.mjs';
import { baseUSDC } from './protocol.mjs';
import { timeline } from './timeline.mjs';
import assert from 'node:assert/strict';
import { emitKeypressEvents } from 'node:readline';
import { PassThrough } from 'node:stream';
import { commandAt, MouseReports } from './tui/mouse.mjs';
import { test } from 'node:test';
import { stripVTControlCharacters as plain } from 'node:util';
import { session } from './session.mjs';
import { Editor } from './tui/editor.mjs';
import { CommandInput } from './tui/input.mjs';
import { diffFrame, terminalView, Transcript } from './tui/layout.mjs';
import { cells, glyphs } from './tui/text.mjs';

test('selection, replacement, undo and redo respect emoji and combining accents', () => {
  const editor = new Editor();
  editor.reset('путь 👩‍💻e\u0301');
  editor.key({ name: 'left', shift: true }, 30);
  editor.key({ name: 'left', shift: true }, 30);
  assert.equal(editor.text.slice(...editor.selection), '👩‍💻e\u0301');
  editor.insert('файл');
  assert.equal(editor.text, 'путь файл');
  editor.key({ name: 'z', ctrl: true }, 30);
  assert.equal(editor.text, 'путь 👩‍💻e\u0301');
  editor.key({ name: 'r', ctrl: true }, 30);
  assert.equal(editor.text, 'путь файл');
  editor.key({ name: 'w', ctrl: true }, 30);
  assert.equal(editor.text, 'путь ');
  editor.key({ name: 'y', ctrl: true }, 30);
  assert.equal(editor.text, 'путь файл');
});

test('visual movement keeps the desired column across newlines and wraps', () => {
  const editor = new Editor();
  editor.reset('abcd\n中\nabcdefg');
  editor.key({ name: 'up' }, 5);
  assert.equal(editor.layout(5).cursor[0], 2);
  editor.key({ name: 'up' }, 5);
  assert.equal(editor.cursor, 6);
  editor.key({ name: 'up' }, 5);
  assert.equal(editor.cursor, 2);
  const offset = editor.cursor;
  assert.equal(editor.layout(120).cursor[0], 2);
  assert.equal(editor.cursor, offset);
});

test('history preserves the draft when moving back to the newest entry', () => {
  const input = new CommandInput();
  const { editor } = input;
  editor.reset('/check');
  editor.commit();
  editor.insert('/note Незавершённое');
  input.handle({ name: 'up' }, 60);
  assert.equal(editor.text, '/check');
  assert.deepEqual(input.matches, []);
  input.handle({ name: 'down' }, 60);
  assert.equal(editor.text, '/note Незавершённое');
});

test('paste is one edit and cannot dispatch embedded commands', async () => {
  const input = new CommandInput();
  input.handle({ name: 'paste-start' }, 40);
  for (const sequence of '/note День 1\r\n/demo') {
    assert.equal(input.handle({ name: sequence === '\r' ? 'return' : sequence, sequence }, 40), undefined);
  }
  input.handle({ name: 'paste-end' }, 40);
  assert.equal(input.editor.text, '/note День 1\n/demo');
  const app = session({ run: () => assert.fail('must not run Billing') });
  const action = input.handle({ name: 'return' }, 40);
  await app.execute(action.line);
  await app.execute('/notes');
  assert.match(app.screen(80), /День 1\n +\/demo/);
  await assert.rejects(app.execute('/demo\n/exit'), /One command/);
  input.handle({ name: 'z', ctrl: true }, 40);
  assert.equal(input.editor.text, '');
});

test('the palette completes arguments, closes on Escape and accepts explicit newlines', () => {
  const input = new CommandInput();
  input.editor.reset('/ste');
  input.handle({ name: 'down' }, 40);
  input.handle({ name: 'tab' }, 40);
  assert.equal(input.editor.text, '/step ');
  input.editor.reset('/note');
  input.handle({ name: 'escape' }, 40);
  assert.deepEqual(input.matches, []);
  input.handle({ name: 'enter' }, 40);
  input.handle({ name: 'return', meta: true }, 40);
  assert.equal(input.editor.text, '/note\n\n');
});

const stateFor = app => ({ app, transcript: new Transcript(), editor: new Editor(), matches: [], choice: 0 });

test('home, evidence and composer stay inside narrow and wide viewports', async () => {
  const app = session({ color: true });
  const state = stateFor(app);
  const layout = terminalView({ color: true, light: false });
  for (const command of ['/clear', '/check', '/guide']) {
    await app.execute(command);
    for (const [width, height] of [
      [40, 13],
      [80, 24],
      [130, 42],
    ]) {
      state.editor.reset('/note 你好 👩‍💻 ' + 'длинная запись '.repeat(14));
      const {
        lines,
        cursor: [x, y],
      } = layout(state, [width, height]);
      assert.equal(lines.length, height);
      assert.ok(x >= 0 && x < width && y >= 0 && y < height);
      for (const line of lines) {
        const used = [...glyphs(plain(line))].reduce((n, g) => n + cells(g.segment), 0);
        assert.ok(used < width, plain(line));
      }
    }
  }
});

test('scrolling retains the prompt and typing only redraws changed rows', async () => {
  const app = session();
  const state = stateFor(app);
  const layout = terminalView({ color: false });
  const home = layout(state, [80, 24]);
  state.transcript.push(home.current);
  await app.execute('/check');
  const check = layout(state, [80, 24]);
  state.editor.insert('x');
  const edited = layout(state, [80, 24]);
  assert.ok(!diffFrame(check, edited).includes('Base mainnet'));
  state.transcript.page(-1);
  const previous = layout(state, [80, 24]);
  assert.match(previous.lines.join('\n'), /INITE Billing/);
  assert.deepEqual(previous.cursor, edited.cursor);
});

test('resizing reflows the selection and returns the caret to its original position', () => {
  const state = stateFor(session());
  const layout = terminalView({ color: true, light: false });
  state.editor.reset('/note ' + 'слово '.repeat(9) + '🌍');
  state.editor.key({ name: 'left', shift: true }, 73);
  const wide = layout(state, [80, 24]);
  const narrow = layout(state, [40, 24]);
  assert.notEqual(narrow.cursor[0], wide.cursor[0]);
  for (const frame of [wide, narrow]) {
    const [x, y] = frame.cursor;
    assert.equal(plain(frame.lines[y]).slice(x).trim(), '🌍');
    assert.match(frame.lines[y], /;7m🌍/);
  }
  assert.deepEqual(layout(state, [80, 24]).cursor, wide.cursor);
  assert.equal(state.editor.text.slice(...state.editor.selection), '🌍');
});

test('readline mouse reports consume releases and wheel events without editing a draft', () => {
  const stream = new PassThrough();
  const mouse = new MouseReports();
  const input = new CommandInput();
  input.editor.reset('/note draft');
  const events = [];
  emitKeypressEvents(stream);
  stream.on('keypress', (_, key) => {
    const event = mouse.read(key.sequence);
    if (!event) input.handle(key, 80);
    else if (event.type !== 'ignore') events.push(event);
  });
  stream.write('\x1b[<0;4;');
  stream.write('24M\x1b[<0;4;24m\x1b[<2;4;24M');
  stream.end('\x1b[<64;4;24M\x1b[<65;4;24M!');
  assert.deepEqual(events, [
    { type: 'click', point: [3, 23] },
    { type: 'wheel', lines: -3 },
    { type: 'wheel', lines: 3 },
  ]);
  assert.equal(input.editor.text, '/note draft!');
});

test('details and back follow the footer after resize and disappear in history', async () => {
  const app = session();
  const state = stateFor(app);
  const layout = terminalView({ color: false });
  const home = layout(state, [80, 24]);
  await app.execute('/check');
  state.transcript.push(home.current);
  const check = layout(state, [80, 24]);
  assert.match(check.lines[23], /\[ Details \]/);
  assert.equal(commandAt(check.links, [13, 23]), undefined);
  const inspect = commandAt(check.links, [3, 23]);
  assert.equal(inspect, '/inspect');
  await app.execute(inspect);
  const details = layout(state, [42, 12]);
  assert.match(details.current, /Base mainnet snapshot/);
  assert.equal(commandAt(details.links, [3, 23]), undefined);
  const back = commandAt(details.links, [3, 11]);
  assert.equal(back, '/back');
  await app.execute(back);
  assert.equal(app.view, 'check');
  state.transcript.page(-1);
  assert.deepEqual(layout(state, [42, 12]).links, []);
});

test('clicking a scrolled timeline row inspects exactly that step without another purchase', async () => {
  let runs = 0;

  const app = session({
    color: true,
    run: async () => {
      runs++;
      return { steps: timeline.map(name => ({ name })), bundle: {} };
    },
  });
  await app.execute('/demo');
  await app.execute('/step 5');
  await app.execute('/steps');
  const state = stateFor(app);
  const layout = terminalView({ color: true });
  state.transcript.offset = 7;
  const list = layout(state, [40, 7]);
  const y = list.lines.findIndex(line => plain(line).includes('9  Recover'));
  assert.ok(y >= 0);
  const command = commandAt(list.links, [7, y]);
  assert.equal(command, '/inspect 9');
  await app.execute(command);
  assert.match(app.screen(80), /recover.*full values/);
  await app.execute('/back');
  assert.equal(app.view, 'steps');
  assert.match(plain(app.screen(80)), /› 5\s+Sign once/);
  await assert.rejects(app.execute('/inspect ' + (timeline.length + 1)), /Choose a number/);
  assert.equal(runs, 1);
});

test('the Roles button opens the overview from both a step and its details', async () => {
  const app = session({ color: true });
  const state = stateFor(app);
  const layout = terminalView({ color: true });
  await app.execute('/check');
  for (const view of ['check', 'inspect']) {
    if (view === 'inspect') await app.execute('/inspect');
    const frame = layout(state, [80, 24]);
    const x = plain(frame.lines[23]).indexOf('[ Roles ]');
    assert.ok(x >= 0);
    const command = commandAt(frame.links, [x + 2, 23]);
    assert.equal(command, '/roles');
    await app.execute(command);
    const guide = layout(state, [80, 24]);
    assert.match(plain(guide.lines[0]), /Who does what/);
    assert.match(plain(guide.lines[19]), /Verifier/);
    assert.equal(commandAt(guide.links, [3, 23]), '/back');
    await app.execute('/back');
    assert.equal(app.view, view);
    assert.equal(layout(state, [80, 24]).current, frame.current);
  }
});

test('agent card and request links show annotated, redacted traffic without running a second login', async () => {
  const { authSession } = await import('./auth-session.mjs');
  const { accountScreen } = await import('./services.mjs');
  let attempts = 0;
  const app = session({
    color: true,
    loadAccount: async () => ({
      agentLogin: async () => {
        attempts++;
        return {
          identity: { agent: 'did:example:agent', owner: null, expires: Date.now() + 60000 },
          authorization: () => 'Bearer test-secret',
        };
      },
      authSession,
      accountScreen,
      readWallet: async () => ({ address: '0x1234', balance: '0', custody: 'own' }),
    }),
  });
  await app.execute('');
  const state = stateFor(app);
  const layout = terminalView({ color: true });
  const frame = () => layout(state, [80, 24]);
  const click = async point => {
    const cmd = commandAt(frame().links, point);
    assert.ok(cmd);
    await app.execute(cmd);
  };
  const paint = palette(true);
  assert.ok(frame().current.includes(paint('1;33', '0 USDC')));
  assert.ok(frame().current.includes(paint('1;32', 'Verified self-agent')));
  await click([4, 23]);
  assert.match(plain(frame().current), /tools\/call auth_session/);
  for (const title of ['Why', 'Route', 'Send', 'Result']) assert.ok(plain(frame().current).includes(title));
  assert.doesNotMatch(frame().current, /test-secret/);
  await click([4, 23]);
  await click([17, 23]);
  assert.equal(app.view, 'requests');
  await click([4, 3]);
  assert.equal(app.view, 'exchange');
  assert.match(plain(frame().current), /auth_session/);
  assert.doesNotMatch(plain(frame().current), /server\/discover/);
  await app.execute('/back');
  assert.equal(app.view, 'requests');
  await app.execute('/logout');
  await app.execute('/inspect');
  assert.match(frame().current, /No events/);
  assert.equal(attempts, 1);
});

test('skipping a playback interval cancels its remaining cues', async () => {
  const { present } = await import('./tui/pacing.mjs');
  const abort = new AbortController();
  const frames = [];
  const step = {
    name: 'discover',
    server: 'test',
    version: '1',
    tools: [{ name: 'read', description: 'read', price: { amount: '20000', unit: baseUSDC } }],
    supported: ['x402'],
    accepted: ['x402'],
    tool: 'read',
    description: 'read',
    required: [],
    wire: [],
    counts: { signatures: 0, executions: 0, submissions: 0 },
  };
  await present(
    { ...step, name: 'discover' },
    {
      signal: abort.signal,
      color: false,
      draw(frame) {
        frames.push(frame);
        abort.abort();
      },
    },
  );
  assert.equal(frames.length, 1);
  assert.match(frames[0], /PLAYBACK.*LOCAL SIMULATION/);
  assert.match(frames[0], /server\/discover/);
  assert.doesNotMatch(frames[0], /tools\/list/);
});

test('the theme respects terminal colour support, background and plain output', () => {
  assert.equal(palette(false)('1;36', 'test'), 'test');
  assert.equal(palette(true, { TERM: 'vt100' })('1;36', 'test'), '\x1b[1;36mtest\x1b[0m');
  const dark = palette(true, { TERM: 'xterm-256color', COLORFGBG: '15;0' });
  const light = palette(true, { TERM: 'xterm-256color', COLORFGBG: '0;15' });
  assert.notEqual(dark('1;36', 'MCP'), light('1;36', 'MCP'));
  assert.equal(plain(light('2', 'text')), 'text');
});
