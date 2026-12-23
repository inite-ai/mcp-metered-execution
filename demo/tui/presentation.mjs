import { dialogue } from './dialogue.mjs';
import { slideFor } from './slides.mjs';
import { stripVTControlCharacters } from 'node:util';
import { fit } from './text.mjs';

const tones = { good: '1;32', bad: '1;31', wait: '1;33', info: '1;36' };
const links = { '→': '───▶', '↔': '◀──▶', '≠': ' ≠  ', '│': '│', '✕': '◀─✕──', '+': '+' };
const center = (text, width) => {
  const left = Math.max(0, Math.floor((width - text.length) / 2));
  return (' '.repeat(left) + text).padEnd(width);
};

function chapter(step) {
  if ('metric' in step) return 'BUYER CHECK  /  OFFLINE';
  switch (step.name) {
    case 'session':
    case 'discover':
    case 'unpaid':
    case 'offer':
      return 'INITE PAID CALLS  /  DRAFT';
    case 'recover':
      return 'RECOVERY  /  FSIG PROPOSAL';
    case 'verify':
      return 'BUYER CHECK';
    default:
      return 'x402';
  }
}

// The center axis separates the two parties (or original and copy).
// Reserve the same rows during playback so that evidence never jumps.
function panels(slide, { width, paint, stage }) {
  const half = (width - 7) / 2;
  const accent = tones[slide.tone];
  const styles = ['1;36', '1', '', '2'];
  const lost = slide.link === '✕';
  const waiting = lost && stage !== 3;
  const left = waiting ? [slide.left[0], 'Waiting…', '', slide.left[3]] : slide.left;
  const row = (value, code) => (code ? paint(code, center(value, half)) : center(value, half));
  return left.map((text, i) => {
    const focus = i === 1;
    const link = focus && stage !== 1 && !waiting ? links[slide.link] : '';
    const right = stage === 1 && i !== 0 ? '' : slide.right[i];
    const leftTone = lost && focus ? (waiting ? '1;33' : accent) : styles[i];
    const rightTone = focus && stage === 3 ? (lost ? '1;32' : accent) : styles[i];
    return row(text, leftTone) + paint(accent, center(link, 7)) + row(right, rightTone);
  });
}

function footer(step, paint) {
  if ('metric' in step) return paint('2', 'Local verification only   ·   No server call');
  const { signatures, executions, submissions } = step.counts;
  return [
    [signatures, 'Signatures'],
    [executions, 'Tool runs'],
    [submissions, 'Transfers sent'],
  ]
    .map(([n, label]) => paint('2', label + '  ') + paint('1', String(n)))
    .join(paint('90', '    │    '));
}

// Keep the request and response aligned across steps. Show only completed
// exchanges, never a timeout or receipt while confirmation is still pending.
function exchangeRows(step, { width, paint, links, exchange, margin }) {
  const indent = ' '.repeat(Math.max(0, Math.floor((width - 67) / 2)));
  return dialogue(step).map(([label, value, packet], i) => {
    if (packet !== undefined) {
      const start = margin.length + indent.length;
      links.push([exchange + i, start, start + 17 + value.length, 'packet:' + packet]);
    }
    const marked = value.replace(/terms\[\d+\]|\b[0-9a-f]{8}\b|t-[0-9a-f]{16}|\d+\.\d+ USDC/g, token =>
      paint(token.endsWith('USDC') ? '1;33' : '35', token),
    );
    return (
      indent +
      paint('36', label.padEnd(15)) +
      (packet === undefined ? paint('90', '│ ') : paint('1;36', '▸ ')) +
      marked
    );
  });
}

// Reserve up to five rows for the exchange, even during playback. On tall
// terminals put extra space between blocks rather than above the title.
function positions(rows) {
  const top = Math.max(0, Math.floor((rows - 24) / 4));
  const title = top + (rows >= 19 ? 3 : 2);
  const actors = title + (rows >= 20 ? 2 : 1);
  const focus = actors + (rows >= 22 ? 2 : 1);
  const exchange = focus + (rows >= 27 ? 5 : 4);
  const verdict = exchange + (rows >= 24 ? 6 : 5);
  return { top, title, actors, focus, exchange, verdict, bottom: rows - top - (rows >= 21 ? 3 : 2) };
}

/** @param {{step:Exclude<import('../trace.mjs').Step,{name:'base'}>, index:number, total:number}} selection */
export function presentation(selection, { columns, rows, paint, cue }) {
  const { step, index, total } = selection;
  const slide = slideFor(step);
  // Odd width leaves two equal panels around the seven-cell connector.
  const width = Math.min(91, columns - 1 - (columns % 2));
  const margin = ' '.repeat(Math.floor((columns - width) / 2));
  const lines = Array(rows).fill('');
  const put = (y, line) => {
    lines[y] = margin + line;
  };
  /** @type {import('./mouse.mjs').Link[]} */
  const links = [];
  const stage = cue?.stage ?? 3;
  const mode = step.fork ? 'LOCAL BASE FORK' : 'LOCAL SIMULATION';
  const progress = String(index + 1).padStart(2, '0') + '/' + total;
  const done = Math.round((width * (index + 1)) / total);
  const { top, title, actors, focus, exchange, verdict, bottom } = positions(rows);
  put(
    top,
    paint('1;36', progress) +
      paint('2', ('   ' + chapter(step)).padEnd(width - progress.length - mode.length) + mode),
  );
  put(top + 1, paint('36', '━'.repeat(done)) + paint('90', '─'.repeat(width - done)));
  const caption = (label, text) => {
    const indent = Math.max(0, Math.floor((width - label.length - text.length - 2) / 2));
    return ' '.repeat(indent) + paint('1;36', label + '  ') + paint('1', text);
  };
  put(title, caption('Problem', slide.problem));
  const pair = panels(slide, { paint, width, stage });
  pair.forEach((row, i) => put(i ? focus + i - 1 : actors, row));
  const [status, why] = slide.result;
  if (cue) {
    put(verdict, paint('1;33', center(cue.marker + '  PLAYBACK', width)));
    put(verdict + 1, center(fit(cue.action, width), width));
  } else {
    exchangeRows(step, { width, paint, links, exchange, margin }).forEach((line, i) =>
      put(exchange + i, line),
    );
    put(verdict, paint(tones[slide.tone], center(status, width)));
    put(verdict + 1, caption('Solution', why));
    const tally = footer(step, paint);
    const size = stripVTControlCharacters(tally).length;
    put(bottom, ' '.repeat(Math.floor((width - size) / 2)) + tally);
  }
  const button = '[ Space  JSON ]';
  const packets = !cue && ('wire' in step || 'wallet' in step);
  const hint = cue
    ? 'Enter  skip wait'
    : '←  back    ' +
      (index + 1 === total ? '→  finish' : '→  next') +
      (packets ? '    ' + button : '') +
      '    /  commands';
  const centered = center(hint, width);
  if (packets) {
    const start = margin.length + centered.indexOf(button);
    links.push([rows - 1, start, start + button.length, 'packet:default']);
  }
  const [before, after] = centered.split(button);
  put(rows - 1, paint('2', before) + (packets ? paint('1;36', button) + paint('2', after) : ''));
  return {
    lines,
    current: lines.join('\n').trimEnd(),
    cursor: /** @type {[number,number]} */ ([0, rows - 1]),
    slide: true,
    links,
  };
}
