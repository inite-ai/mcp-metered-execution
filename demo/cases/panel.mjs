import { proposalScreen, proposalFor } from './proposals.mjs';
import { amount, short } from '../exchanges.mjs';
import { cases, scenarioIds, scenarioNumber, suite } from '../scenarios.mjs';
import { prepareBilling } from '../runtime.mjs';
import { page } from '../commands.mjs';

/** @type {Array<[first:number,last:number,label:string]>} */
const groups = [
  [1, 14, 'Purchase and recovery'],
  [15, 26, 'Price, wallet and expiry'],
  [27, 35, 'Delivery, settlement and storage'],
  [36, 48, 'Tool effects and deadlines'],
  [49, cases.length, 'Recovery evidence'],
];
const groupOf = id => groups.findIndex(([start, end]) => id >= start && id <= end);
const modelCount = cases.filter(([, source]) => source === 'Model').length;
const origin = source => (source === 'Billing' ? 'Local MCP' : source);
function status(result) {
  if (!result) return 'NOT RUN';
  if (!result.ok) return 'FAIL';
  if (result.negativeControl) return 'REPRODUCED';
  if (result.limitation) return 'LIMIT';
  return result.source === 'Model' ? 'MODEL OK' : 'PASS';
}

function badge(result, paint) {
  const color = !result
    ? '2'
    : !result.ok
      ? '1;31'
      : result.negativeControl || result.limitation || result.source === 'Model'
        ? '1;33'
        : '1;32';
  return paint(color, status(result));
}

function field(label, value, paint) {
  const lines = [];
  let line = '';
  for (const word of value.split(' ')) {
    if (line && line.length + word.length > 55) {
      lines.push(line);
      line = '';
    }
    line += (line ? ' ' : '') + word;
  }
  lines.push(line);
  return lines.map((text, i) => '  ' + paint('36', (i ? '' : label).padEnd(20)) + text);
}

function effects(result) {
  if (result.mined === undefined) return [];
  const { signatures, executions, submissions } = result.counts;
  return [
    '',
    `  Signed ${signatures}   Tool runs ${executions}   Submitted ${submissions}   Mined ${result.mined}`,
    '  Charged ' +
      amount(result.charged) +
      '   ·   Balance ' +
      amount(result.balance) +
      '   ·   Local test funds',
  ];
}

function toolComparison(swap, paint) {
  return [
    '',
    paint('1;36', '  Same invoice, key, nonce and signed payment'),
    '  Paid       ' + swap.tool.padEnd(19) + amount(swap.amount),
    '  Attempt    ' + swap.alternate.padEnd(19) + amount(swap.alternateAmount),
    '  Server     ' + paint('1;31', swap.code + ' · ' + swap.reason),
    '  Reason     ' + swap.detail,
    '  Balance    ' + amount(swap.balance) + ' after both requests',
    '',
  ];
}

function detail(selected, result, paint) {
  const title = text => paint('1;36', text);
  const [name, source, expected] = cases[selected - 1];
  const edit = result?.edit;
  const proposal = proposalFor(selected);
  const lines = [
    title('  ' + selected + '  ' + name + '   ·   ' + origin(source)) + '   ' + badge(result, paint),
    '',
    ...field(proposal ? 'Scenario' : 'Expected', proposal?.when ?? expected, paint),
    ...field('Observed', result?.observed ?? 'Not run yet', paint),
  ];
  if (result?.facts) {
    lines.push(
      '',
      ...result.facts.flatMap(([label, value]) => field(label, String(value), paint)),
      ...effects(result),
    );
    if (result.limitation) lines.push('  ' + paint('1;33', 'Limit'.padEnd(20) + result.limitation));
    if (!proposal) lines.push('', ...field('Host action', result.action, paint));
  } else {
    lines.push(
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

      ...(result?.counts ? ['  Counters   ' + JSON.stringify(result.counts)] : []),
      ...(result?.tx ? ['  Tx         ' + result.tx] : []),
      ...(result?.resultHash ? ['  Result     ' + result.resultHash] : []),
      ...(result?.sources
        ? [
            ...result.observations.flatMap(row => [
              ...field(
                'Source',
                row.source +
                  ' · ' +
                  row.status +
                  (row.confirmations != null
                    ? ' · ' + row.confirmations + ' confirmations'
                    : row.source === 'snapshot'
                      ? ' · live unchecked'
                      : ''),
                paint,
              ),
              ...field('Query', 'Block ' + row.window.block + ' · ' + row.checkedAt, paint),
            ]),
            '',
            ...result.checks.map((c, i) => '  ' + (i + 1) + '  ' + c),
          ]
        : []),
    );
  }
  if (proposal) {
    const { outcome, answer, settlement } = proposal.lookup;
    const state = [outcome, answer, settlement?.status && 'payment ' + settlement.status]
      .filter(Boolean)
      .join(' · ');
    lines.push(
      title('  Protocol proposal   ·   ' + state),
      ...field('MCP server', proposal.server, paint),
      ...field('Host action', proposal.client, paint),
      ...field('Target test', proposal.test, paint),
    );
  }
  if (source === 'Model') lines.push('  Draft model only. No live payment or ledger.');
  return [...lines, '  Enter  list     /run ' + selected + '     /limits     /failures'].join('\n');
}

function summary(records) {
  const passed = records.filter(r => r.ok);
  const models = passed.filter(r => r.source === 'Model').length;
  const limits = passed.filter(r => r.limitation).length;
  return `  ${passed.length - models}/${cases.length - modelCount} checks   ${models}/${modelCount} models   ${limits} ${limits === 1 ? 'limit' : 'limits'}   ${records.length - passed.length} failed`;
}

export function scenarioPanel({ paint, progress, signal, executeSuite = suite }) {
  const results = new Map();
  let selected = 0;
  let group = 0;
  let filter = '';
  async function run(selection) {
    const ids = scenarioIds(selection);
    if (ids.includes(13)) prepareBilling();
    const batch = await executeSuite(selection, { signal, progress });
    for (const result of batch) results.set(result.id, result);
    selected = ids.length === 1 ? ids[0] : 0;
    group = groupOf(ids[0]);
    filter = '';
    return batch.every(result => result.ok);
  }
  function select(command, arg) {
    if (command === 'proposals') {
      const id = arg ? page(arg, cases.length) + 1 : 0;
      if (id && !proposalFor(id)) throw Error('Open /proposals to see the available cases.');
      filter = command;
      selected = id;
      return;
    }
    if (command === 'case') {
      selected = page(scenarioNumber(arg), cases.length) + 1;
      if (filter === 'proposals') filter = '';
      group = groupOf(selected);
      return;
    }
    group = arg ? page(arg, groups.length) : 0;
    selected = 0;
    filter = ['limits', 'failures'].includes(command) ? command : '';
  }
  function move(delta) {
    if (selected) {
      selected = 0;
      return true;
    }
    if (filter || !groups[group + delta]) return false;
    group += delta;
    return true;
  }
  function screen() {
    if (filter === 'proposals')
      return proposalScreen({ names: cases.map(([name]) => name), selected, paint });
    if (selected) return detail(selected, results.get(selected), paint);
    const [start, end, label] = groups[group];
    const title =
      filter === 'limits'
        ? 'Observed limitations'
        : filter
          ? 'Failed scenarios'
          : `${group + 1}/${groups.length}  ${label}   ·   /run ${start}-${end}`;
    const lines = cases.flatMap(([name, source], i) => {
      const id = i + 1;
      const result = results.get(id);
      if (filter === 'limits' && !result?.limitation) return [];
      if (filter === 'failures' && result?.ok !== false) return [];
      if (!filter && (id < start || id > end)) return [];
      return [
        '  ' +
          String(id).padStart(2) +
          '  ' +
          name.padEnd(34) +
          origin(source).padEnd(12) +
          badge(result, paint),
      ];
    });
    const empty = filter === 'limits' ? 'No limitations recorded.' : 'No failures recorded.';
    return [
      paint('1;36', '  ' + title),
      summary([...results.values()]),
      ...(lines.length > 14 ? [] : ['']),
      ...(lines.length ? lines : ['  ' + empty + ' ' + results.size + ' of ' + cases.length + ' run.']),
      '',
      '  /run N   /run all   /case N   /limits   /failures   /proposals',
      '  LIMIT = check reproduced a limitation. Model = proposed behavior.',
    ].join('\n');
  }
  function hint() {
    if (selected) return 'Enter  list';
    if (filter) return 'Enter  return';
    return group === groups.length - 1 ? 'Enter  return   b  previous group' : 'Enter  next group   b  back';
  }
  return { run, screen, select, move, hint };
}
