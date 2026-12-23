import { stripVTControlCharacters } from 'node:util';
import { palette } from './theme.mjs';
import { presentation } from './presentation.mjs';
import { outline } from './outline.mjs';
import { fit, wrapOutput } from './text.mjs';

/**
 * @typedef {[columns: number, rows: number]} Size
 * @typedef {import('./editor.mjs').Point} Point
 * @typedef {{lines: string[], cursor: Point, slide?: boolean}} Frame
 * @typedef {import('./mouse.mjs').Link} Link
 */

export const inputWidth = columns => Math.max(2, columns - 7);

function welcome(width, { paint, signedIn }) {
  const dim = text => paint('2', text);
  const edge = Math.min(55, width - 4);
  const border = (left, right) => dim('  ' + left + '─'.repeat(edge) + right);
  const row = (text, style = '1') =>
    dim('  │') + paint(style, fit('  ' + text, edge).padEnd(edge)) + dim('│');
  if (width < 50)
    return [
      border('╭', '╮'),
      row('>_  INITE'),
      row('Billing · local', '36'),
      row(signedIn ? 'Auth · connected' : 'Auth · sign in', '2'),
      row('Base · saved logs', '2'),
      border('╰', '╯'),
      '',
      '  ' + paint('1;36', '/agent') + '  Agent + balance',
      '  ' + paint('1;36', '/demo ') + '  Run locally',
      '  ' + paint('1;36', '/check') + '  Verify Base',
      '  ' + paint('1;36', '/roles') + '  Who does what',
      '  ' + paint('1;36', '/guide') + '  Инструкция',
    ].join('\n');
  const item = (command, description) => '    ' + paint('1;36', command.padEnd(19)) + description;
  const heading = (title, note) => '  ' + paint('1', title) + dim('   ·   ' + note);
  const lines = [
    '  ' + paint('1;36', '>_  INITE') + paint('1', '   MCP Paid Calls') + dim('    /    FSIG #22'),
    '  ' + paint('90', '─'.repeat(Math.min(width - 4, 73))),
    '',
    heading('INITE Auth', signedIn ? 'Connected' : 'Signed out'),
    item('/agent', 'Sign in and read your Base USDC balance'),
    item('/agent register', 'Register an agent DID and open its wallet'),
    item('/login', 'Personal wallet · Passkey · wallet:pay'),
    item('/wallet', 'Refresh balance     /logout  disconnect'),
    dim('    Personal access may add a pending agent. No live payments.'),
    '',
    heading('INITE Billing', 'One operationKey · one charge'),
    item('/demo', 'Run the purchase with simulated funds'),
    item('/fork', 'Use the USDC contract on a local Base fork'),
    item('/scenarios', '/run all    /coverage'),
    '',
    heading('Evidence & guide', 'Offline'),
    item('/check', 'Verify a saved Base mainnet transaction'),
    item('/roles', 'See who signs, charges and runs the tool'),
    item('/guide', 'Инструкция и сценарий выступления'),
  ];
  return lines.join('\n');
}

// The history is anchored at the first line of the current result. Earlier
// responses remain scrollable, never pushing the editor off the screen.
export class Transcript {
  #entries = [];
  offset = 0;
  pageSize = 1;

  push(text) {
    this.#entries.push(text);
    if (this.#entries.length > 60) this.#entries.shift();
    this.offset = 0;
  }

  clear() {
    this.#entries = [];
    this.offset = 0;
  }

  page(direction) {
    this.offset += direction * this.pageSize;
  }

  visible(current, [width, height]) {
    const present = wrapOutput(current, width);
    const previous = this.offset < 0 ? wrapOutput(this.#entries.join('\n\n') + '\n', width) : [];
    this.pageSize = Math.max(1, height - 2);
    this.offset = Math.max(
      this.#entries.length ? -previous.length : 0,
      Math.min(this.offset, Math.max(0, present.length - height)),
    );
    const top = previous.length + this.offset;
    const lines = previous.concat(present).slice(top, top + height);
    const below = Math.max(0, present.length - this.offset - height);
    return { lines, below, above: this.offset };
  }
}

// The theme is shared by the command menu, the input buffer and the footer.
export function terminalView({ color, light = false }) {
  const paint = palette(color);
  const panel = light ? '48;5;254;38;5;235' : '48;5;236;38;5;255';
  const shade = (style, text) => paint(style ? panel + ';' + style : panel, text);

  function editorRow(row, editor) {
    const [start, end] = editor.selection;
    const commandEnd = editor.text.startsWith('/') ? editor.text.split(/\s/, 1)[0].length : 0;
    const spans = [];
    for (const ch of row.chars) {
      const active = ch.index >= start && ch.index < end;
      const style = active ? '7' : ch.index < commandEnd ? (light ? '1;34' : '1;96') : '';
      if (spans.at(-1)?.style !== style) spans.push({ style, text: '' });
      spans.at(-1).text += ch.text;
    }
    return spans.map(span => shade(span.style, span.text)).join('');
  }

  /** @returns {Frame & {position: string}} */
  function composer(state, [columns, height]) {
    const { editor, app } = state;
    const width = inputWidth(columns);
    const {
      rows,
      cursor: [x, y],
    } = editor.layout(width);
    const first = Math.max(0, y - height + 1);
    const placeholder = state.preview ? 'Enter / Esc  skip wait' : app.hint();
    const hint = editor.text ? '' : fit(placeholder, width);
    const lines = rows.slice(first, first + height).map((row, i) => {
      const prefix = first + i === 0 ? '  › ' : '    ';
      const tail = ' '.repeat(Math.max(0, columns - 5 - row.size - hint.length));
      return shade('1', prefix) + editorRow(row, editor) + shade('2', hint) + shade('', tail);
    });
    return { lines, cursor: [4 + x, y - first], position: y + 1 + '/' + rows.length };
  }

  function menu({ matches, choice }, [width, count]) {
    const start = Math.max(0, Math.min(choice - count + 1, matches.length - count));
    return matches.slice(start, start + count).map(([name, desc, arg], i) => {
      const selected = i + start === choice;
      const command = ('/' + name + (arg ? ' ' + arg : '')).padEnd(15);
      const prefix = (selected ? '  › ' : '    ') + command;
      return (
        paint(selected ? '1;36' : '1', fit(prefix, width)) +
        paint(selected ? '36' : '2', fit(desc, Math.max(0, width - prefix.length)))
      );
    });
  }

  // Keep each button and its hit target together. If the terminal is too
  // narrow for a second action, /roles is still available from the menu.
  function stepActions({ view, hasMcp }, [width, rows]) {
    /** @type {Link[]} */
    const links = [];
    let text = '';
    const add = (label, command) => {
      const start = text.length + 2;
      const end = start + label.length;
      if (end >= width) return;
      text += '  ' + label;
      links.push([rows - 1, start, end, command]);
    };
    const back = ['inspect', 'roles', 'requests', 'exchange'].includes(view);
    if (view === 'account') {
      add('[ Details ]', '/inspect');
      add('[ Requests ]', '/requests');
      return { text, links, hint: '/inspect   /requests' };
    }
    if (view === 'requests' || view === 'exchange') {
      add('[ Back ]', '/back');
      if (view === 'exchange') add('[ Requests ]', '/requests');
      return { text, links, hint: view === 'requests' ? 'Select a row or /request N' : 'Enter return' };
    }
    if (back) add('[ Back ]', '/back');
    else if (view === 'check' || view === 'trace') add('[ Details ]', '/inspect');
    if (text && view !== 'roles') add('[ Roles ]', '/roles');
    if (view === 'trace' && hasMcp) add('[ MCP JSON ]', '/mcp');
    if (view === 'trace') {
      add('[ RU ]', '/ru');
      add('[ Recovery ]', '/recovery');
    }
    return {
      text,
      links,
      hint: back ? 'Enter return' : view === 'trace' ? '/steps   ·   / for commands' : '/inspect    /roles',
    };
  }

  function footer({ matches, view, label, actions }, width) {
    let hint = '/ commands    Ctrl+J newline    PgUp history';
    if (matches.length) hint = '↑↓ select   Tab complete   Enter choose   Esc close';
    else if (view.above < 0) hint = 'PgUp / PgDn  history    Esc  return';
    else if (view.below) hint = 'PgDn  ' + view.below + ' more lines    PgUp  scroll';
    else if (view.above) hint = 'PgUp  scroll    Esc  return';
    if (actions.text) {
      const tip = view.below || view.above ? 'PgUp / PgDn  scroll' : actions.hint;
      const buttons = actions.text.replace(
        /\[ [^\]]+ \]/g,
        button => paint('90', '[') + paint('1;36', button.slice(1, -1)) + paint('90', ']'),
      );
      return buttons + paint('2', fit('   ' + tip, width - actions.text.length));
    }
    const line =
      width >= hint.length + label.length + 6
        ? '  ' + hint.padEnd(width - label.length - 4) + label
        : fit('  ' + hint, width);
    return paint('2', line);
  }

  /** @param {Size} size @returns {Frame & {current: string, links: Link[]}} */
  return function layout(state, size) {
    const [columns, rows] = size;
    const { app, editor, transcript, matches, busy, failure } = state;
    const width = Math.max(1, columns - 1);
    if (columns < 24 || rows < 6)
      return {
        lines: [fit('Enlarge terminal', width), ...Array(Math.max(0, rows - 1)).fill('')],
        cursor: [0, Math.max(0, rows - 1)],
        current: '',
        links: [],
      };
    if (state.viewer) return state.viewer.render({ width, rows, paint });
    const slide = app.slide;
    if (
      slide &&
      columns >= 68 &&
      rows >= 17 &&
      !failure &&
      !app.notice &&
      (state.cue || (!busy && !editor.text && !matches.length && !transcript.offset))
    ) {
      return presentation(slide, { columns, rows, paint, cue: state.cue });
    }
    const margin = rows >= 12 ? 1 : 0;
    const pad = color ? shade('', ' '.repeat(width)) : '─'.repeat(width);
    const input = composer(state, [columns, Math.min(8, Math.floor(rows / 3))]);
    const bottom = margin ? [pad, ...input.lines, pad] : input.lines;
    const choices = menu(state, [width, Math.max(1, Math.min(6, rows - bottom.length - 6))]);
    const status = failure || (state.preview ? '' : busy ? state.progress || 'Working…' : app.notice);
    const statusRows = status
      ? wrapOutput(status, width - 2)
          .slice(0, Math.max(1, rows - 5))
          .map(line => paint(failure ? '1;31' : '32', '  ' + line))
      : [];
    const height = Math.max(1, rows - bottom.length - choices.length - statusRows.length - 1);
    // Never put a second column in history. Reflow the reading pane first,
    // then place links only on visible rows of the current purchase.
    const nav =
      transcript.offset === 0 && !matches.length && !failure && !status
        ? outline(app.outline, { width: Math.min(width, 140), height, paint })
        : undefined;
    const pane = nav?.pane ?? width;
    const contentWidth = Math.min(pane, 112);
    const timeline =
      app.view === 'steps'
        ? app.stepList(contentWidth)
        : app.view === 'requests'
          ? app.requestList(contentWidth)
          : [];
    const current =
      state.preview ||
      (timeline.length
        ? timeline.map(([text]) => text).join('\n')
        : app.view === 'home'
          ? welcome(width, { paint, signedIn: app.signedIn })
          : app.screen(contentWidth, height));
    const view = transcript.visible(current, [pane, height]);
    const interactive = !busy && !matches.length && view.above >= 0;
    const actions = stepActions(
      {
        view: interactive ? app.view : undefined,
        hasMcp: app.hasMcp,
      },
      size,
    );
    const links = actions.links;
    if (interactive) {
      timeline.forEach(([text, command], i) => {
        const row = i - view.above;
        if (command && row >= 0 && row < height)
          links.push([row, 2, stripVTControlCharacters(text).length, command]);
      });
    }
    const body = view.lines;
    while (body.length < height) body.push('');
    if (nav && !view.above && !view.below) nav.attach(body, interactive ? links : []);
    const label = state.preview
      ? 'Playback'
      : busy
        ? 'Working'
        : editor.text
          ? 'Ln ' + input.position
          : app.pending
            ? 'Esc · cancel auth'
            : app.signedIn
              ? 'INITE  ·  signed in'
              : 'INITE  ·  local';
    const lines = [
      ...body,
      ...statusRows,
      ...choices,
      ...bottom,
      footer({ matches, view, label, actions }, width),
    ];
    const [x, y] = input.cursor;
    return { lines, cursor: [x, lines.length - bottom.length - 1 + margin + y], current, links };
  };
}

// Update only changed rows. The editor uses the terminal's native caret.
/** @param {Frame | undefined} previous @param {Frame} frame */
export function diffFrame(previous, frame) {
  const [x, y] = frame.cursor;
  let out = '\x1b[?25l';
  for (const [i, line] of frame.lines.entries()) {
    if (line !== previous?.lines[i]) out += '\x1b[' + (i + 1) + ';1H\x1b[2K' + line;
  }
  if (frame.slide) return out;
  return out + '\x1b[' + (y + 1) + ';' + (x + 1) + 'H\x1b[?25h';
}
