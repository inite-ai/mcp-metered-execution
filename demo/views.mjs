import { proofLines } from './comparison.mjs';
import { readFileSync } from 'node:fs';
import { timeline } from './timeline.mjs';
import { commands } from './commands.mjs';
import { participantsFor, roleGuide, roleLines } from './roles.mjs';
import { commentary, palette, stepRenderer } from './screens.mjs';
import { walkthrough } from './walkthrough.mjs';
import { wireLines } from './wire.mjs';

export const guide = readFileSync(new URL('./GUIDE.ru.md', import.meta.url), 'utf8')
  .trim()
  .split(/^## /m)
  .slice(1);

const explanations = readFileSync(new URL('./STEPS.ru.md', import.meta.url), 'utf8')
  .split(/^## /m)
  .slice(1);

export function views({ color, account, scenarios, notes }) {
  const paint = palette(color);
  const title = s => paint('1;36', s);
  const muted = s => paint('2', s);
  function explain(name) {
    const index = timeline.indexOf(name);
    const page = explanations[index];
    if (!page) return title('  Обновите консоль через npm start.');
    const [heading, ...lines] = page.trim().split('\n');
    return [
      title('  Шаг ' + heading),
      ...lines.map(
        line =>
          '  ' +
          line
            .replace(/\*\*([^*]+)\*\*/g, (_, s) => title(s))
            .replace(/`([^`]+)`/g, (_, s) => paint('1;32', s)),
      ),
      '',
      muted('  Enter  вернуться к показу    /inspect ' + (index + 1) + '  детали'),
    ].join('\n');
  }

  // Render one row per target. The terminal uses these same rows for hit
  // testing, so resizing or scrolling cannot change which step a link opens.
  /** @returns {Array<[text: string, command?: string]>} */
  function stepList(width, { trace, index }) {
    return [
      [title('  Last purchase  ·  /step N'.slice(0, width))],
      ...trace.steps.map((step, i) => {
        const marker = (i === index ? '  › ' : '    ') + (i + 1) + '  ';
        const label = step.title ?? commentary[step.name][0];
        const button = '  [ Details ]';
        const room = Math.max(1, Math.min(36, width - marker.length - button.length));
        const text = label.length > room ? label.slice(0, room - 1) + '…' : label.padEnd(room);
        const row = (i === index ? title(marker + text) : marker + text) + title(button);
        return [row, '/inspect ' + (i + 1)];
      }),
    ];
  }

  // Show long hashes on their own line for copying. Expand nested terms
  // separately so a key and its JSON punctuation never split a 32-byte value.
  function detailLines(fields, width) {
    return Object.entries(fields).flatMap(([key, value]) => {
      if (key === 'terms') {
        const entries = Object.entries(value).map(([field, v]) => ['terms.' + field, v]);
        return detailLines(Object.fromEntries(entries), width);
      }
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      const indent = key.length + text.length + 5 >= width ? '\n    ' : '  ';
      return ['  ' + title(key) + indent + text];
    });
  }

  function content(width, state) {
    const { showingRoles, inspection, view, requestIndex, section, index, trace, snapshot, current } = state;
    if (showingRoles) return roleGuide(paint);
    if (inspection) {
      const { name, wire, ...fields } = inspection.step;
      // The wire already includes the complete unpaid request.
      if (wire) delete fields.request;
      if (inspection.russian) return explain(name);
      if (inspection.json)
        return [title('  MCP · ' + name + '  /  captured JSON-RPC'), ...wireLines(wire, paint)].join('\n');
      if ('metric' in inspection.step)
        return [
          title('  ' + commentary[name][0]),
          '',
          ...proofLines(inspection.step, paint),
          '',
          ...roleLines(participantsFor(name).participants, title),
        ].join('\n');
      const [heading, what, why, check] = commentary[name];
      return [
        title('  ' + name + '  ·  full values  ·  ' + heading),
        '',
        '  ' + muted('What   ') + what,
        '  ' + muted('Why    ') + why,
        '  ' + muted('Check  ') + check,
        '',
        ...walkthrough(inspection.step, paint),
        ...roleLines(participantsFor(name).participants, title),
        '',
        ...(wire ? wireLines(wire, paint) : []),
        ...detailLines(fields, width),
      ].join('\n');
    }
    switch (view) {
      case 'account':
        return account.screen();
      case 'requests':
        return account.journal
          .list(width)
          .map(([row]) => row)
          .join('\n');
      case 'exchange':
        return account.journal.details(requestIndex);
      case 'scenarios':
        return scenarios.screen();
      case 'notes':
        return [
          title('  Session notes'),
          '',
          ...(notes.length
            ? notes.map((n, i) => '  ' + title(String(i + 1)) + '  ' + n.replaceAll('\n', '\n     '))
            : ['  Use /note to add your first note.']),
        ].join('\n');
      case 'home':
        return [
          title('  ◇  INITE') + '   MCP Paid Calls    ' + muted('FSIG  /  #22'),
          '',
          '  /agent   Sign in with the saved key → Billing MCP → wallet',
          '  /agent register   Publish an agent DID and open its wallet',
          '  /login   Personal wallet delegation · Passkey → wallet_balance',
          '  /wallet  Refresh the active balance     /logout  disconnect',
          '  /fork    Local Base fork    /scenarios  Browse cases',
          '  One purchase. Recover by key, then retry after a price change.',
          '  Can the buyer recover the answer without paying twice?',
          '',
          '  ' + title('/demo ') + '   Run Billing with local keys and a simulated chain',
          '  ' + title('/recovery') + '   Jump to the lookup in your last purchase',
          '  ' + title('/check') + '   Verify a recorded Base transaction offline',
          '  ' + title('/roles') + '   See who does what',
          '  ' + title('/guide') + '   Инструкция и сценарий на две минуты',
          '',
          muted('  INITE Billing runs the wallet and gateway locally.'),
          muted('  /demo uses test funds. /login requests wallet:pay and reads your balance.'),
        ].join('\n');
      case 'help':
        return [
          title('  Commands'),
          '',
          ...commands.map(
            ([key, description, arg]) =>
              '  ' + title(('/' + key + (arg ? ' ' + arg : '')).padEnd(15)) + description,
          ),
        ].join('\n');
      case 'guide':
        return (
          title('  Guide  ·  ' + (section + 1) + '/' + guide.length) +
          '\n\n' +
          guide[section]
            .trim()
            .split('\n')
            .map((s, i) => '  ' + (i ? s.replace(/`([^`]+)`/g, (_, text) => title(text)) : paint('1', s)))
            .join('\n')
        );
      case 'steps':
        return stepList(width, state)
          .map(([text]) => text)
          .join('\n');
      case 'check':
      case 'trace': {
        const renderStep = stepRenderer({ width, color, height: state.height });
        if (view === 'check') return renderStep(snapshot, [1, 1]);
        return renderStep(current, [index + 1, trace.steps.length]);
      }
    }
  }

  return { content, stepList };
}
