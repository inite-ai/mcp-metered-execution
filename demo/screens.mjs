import { comparison, comparisonMode } from './comparison.mjs';
import { sequence } from './sequence.mjs';
import { compactRequest, syntax } from './wire.mjs';
import { participantsFor } from './roles.mjs';

import { commentary } from './narration.mjs';
import { exchanges, short } from './exchanges.mjs';
import { incompatible } from './timeline.mjs';
import { palette } from './tui/theme.mjs';
export { commentary, palette };
/**
 * @typedef {import('./trace.mjs').Steps} Steps
 * @typedef {[current:number,total:number]} Progress
 * @typedef {[label:string,value:string]} Field
 * @typedef {[route:string,fields:Field[]]} Section
 */

function highlight(value, paint) {
  return value.replace(
    /\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b|not_executed|unavailable|✕ FAIL|✓ PASS|DROPPED|ETIMEDOUT|REJECTED|ACCEPTED|MATCH|true|\d+\.\d+ USDC|(?:0x|sha256:)?[0-9a-fA-F]{7,}…\w+|did:web:\S+|call_\w+|"[^"]*"|payment_required/g,
    token =>
      paint(
        token === 'not_executed' ||
          token === 'unavailable' ||
          token === '✕ FAIL' ||
          token === 'DROPPED' ||
          token === 'ETIMEDOUT' ||
          token === 'REJECTED' ||
          (token === 'true' && (value.includes('REJECTED') || value.includes('isError')))
          ? '1;31'
          : /^(✓ PASS|ACCEPTED|MATCH|true|")/.test(token)
            ? '1;32'
            : token.endsWith('USDC') || token === 'payment_required'
              ? '1;33'
              : '35',
        token,
      ),
  );
}

function counters({ signatures, executions, submissions }, paint) {
  const count = (label, n) => paint('2', label + '  ') + paint(n ? '1' : '2', String(n));
  return (
    '  ' +
    [
      count('Wallet signatures', signatures),
      count('Tool runs', executions),
      count('Transfers sent', submissions),
    ].join(paint('90', '   │   '))
  );
}

function banner({ title, mode, progress }, { width, height, paint }) {
  const [current, total] = progress;
  const position =
    total > 1 ? String(current).padStart(2, '0') + '/' + String(total).padStart(2, '0') + '  ' : '';
  const space = width - position.length - title.length - mode.length - 4;
  const header =
    '  ' +
    paint('1;36', position) +
    paint('1', title) +
    (space >= 2 ? ' '.repeat(space) : '\n  ') +
    paint('2', mode);
  if (height < 22 || width < 73) return [header];
  const length = width - 4;
  const done = total > 1 ? Math.round((length * current) / total) : 0;
  return [header, '  ' + paint('36', '━'.repeat(done)) + paint('90', '─'.repeat(length - done)), ''];
}

// Both the batch command and the interactive console use the same layout.
export function stepRenderer({ width, color = false, height = 20 }) {
  const paint = palette(color);
  const roomy = height >= 25 && width >= 79;

  function wrap(prefix, value, { label = '2', tone = undefined } = {}) {
    const lines = [];
    let line = '';
    const formatted = () => paint(label, prefix) + (tone ? paint(tone, line) : highlight(line, paint));
    for (const word of value.split(' ')) {
      if (line && prefix.length + line.length + word.length + 1 >= width) {
        lines.push(formatted());
        const stem = prefix.startsWith('  │') ? '  │' : '';
        prefix = stem.padEnd(prefix.length);
        line = '';
      }
      line += (line ? ' ' : '') + word;
    }
    return [...lines, formatted()];
  }

  /** @param {Field} field */
  function fieldLines([key, value], last) {
    if (width < 60) return [paint('2', '    ' + key), ...wrap('    ', value)];
    const prefix = (last ? '  ╰ ' : '  │ ') + key.padEnd(width >= 88 ? 23 : 21);
    const truncate = key === 'Transaction' && value.length + prefix.length >= width;
    const tone =
      key === 'Altered copy'
        ? '1;31'
        : key === 'Signed original' && value.includes('value =')
          ? '1;32'
          : undefined;
    return wrap(prefix, truncate ? short(value) : value, { tone });
  }

  /** @param {Section} section */
  function sectionLines([route, fields]) {
    const [direction, ...context] = route.split(' · ');
    const header =
      paint('36', '  ╭ ') +
      paint('1', direction) +
      (context.length ? paint('36', ' · ' + context.join(' · ')) : '');
    const rows = fields.flatMap((field, i) => fieldLines(field, i === fields.length - 1));
    return ['', header, ...rows];
  }

  /**
   * @template {keyof Steps} K
   * @param {import('./trace.mjs').Step<K>} step
   * @param {Progress} progress
   */
  return function renderStep(step, progress) {
    if (!step) return paint('1;31', incompatible);
    if (!Object.hasOwn(commentary, step.name)) return paint('1;31', incompatible);
    const [title, what, why, check] = commentary[step.name];

    const protocol =
      step.name === 'session'
        ? 'MCP'
        : ['discover', 'unpaid', 'offer'].includes(step.name)
          ? 'INITE DRAFT'
          : 'x402';
    const mode =
      'metric' in step
        ? comparisonMode(step.name)
        : step.name === 'base'
          ? 'BASE MAINNET  /  SAVED EVIDENCE'
          : step.fork
            ? protocol + '  /  LOCAL BASE FORK'
            : protocol + '  /  LOCAL SIMULATION';
    const heading = banner({ title, mode, progress }, { width, height, paint });
    if ('metric' in step) return [...heading, ...comparison(step, { paint, roomy })].join('\n');
    const sections = exchanges[step.name](step);
    const diagram = width >= 73 ? sequence(step, { paint, width }) : undefined;
    const lines = [
      ...heading,
      ...(diagram ?? wrap('  Who    ', participantsFor(step.name).who)),
      ...(roomy && diagram?.length > 1 ? [''] : []),
      ...wrap('  What   ', what),
      ...wrap('  Why    ', why),
      ...('request' in step
        ? [
            '',
            paint('1;36', '  tools/call  ·  JSON-RPC request #' + step.request.id),
            ...syntax(compactRequest(step.request), paint)
              .split('\n')
              .map(line => '    ' + line),
          ]
        : []),
      ...sections.flatMap(sectionLines),
      '',
      ...(roomy ? [paint('90', '  ' + '─'.repeat(width - 4))] : []),
      ...wrap('  Check  ', check, { label: step.name === 'settle' ? '1;33' : '1;36' }),
    ];
    if (step.counts) lines.push(...(roomy ? [''] : []), counters(step.counts, paint));
    return lines.join('\n');
  };
}
