import { isHttpProblem } from './problem.mjs';
// Only the operation that produced an event may update it. Never retain
// a request body, a browser URL with query parameters, or response headers.
import { AsyncLocalStorage } from 'node:async_hooks';
import { fit } from './tui/text.mjs';

const context = new AsyncLocalStorage();
const capture = (journal, run) => context.run(journal, run);

export function beginRequest({ title, route, send, why }) {
  const journal = context.getStore();
  if (!journal) return () => {};
  const row = { title, route, send, why, status: 'WAIT', result: 'Waiting for reply', elapsed: 0 };
  const start = performance.now();
  journal.record(row);
  return (status, result) => {
    if (row.status !== 'WAIT') return;
    row.status = String(status);
    row.elapsed = Math.round(performance.now() - start);
    row.result = result;
    journal.redraw();
  };
}

// Include optional SDK requests too. A stateless MCP endpoint can decline
// the optional GET event stream while still serving all POST requests.
const actions = {
  initialize: ['Agree on the MCP version and server capabilities.', 'Handshake response'],
  'notifications/initialized': ['Tell Billing the MCP client is ready.', 'Notification delivered'],
  'tools/list': ['Discover whether this identity has the expected wallet tool.', 'Tool catalogue received'],
  'tools/call': ['Read this identity’s Base balance. No payment is submitted.', 'Wallet reply received'],
  stream: ['Check whether Billing offers a server event stream.', 'Event stream available'],
};
export async function billingFetch(url, init) {
  const message = init.body ? JSON.parse(init.body) : {};
  const kind = message.method ?? 'stream';
  const [why, reply] = actions[kind] ?? ['MCP transport request', 'Response received'];
  const tool = message.params?.name;
  const name = kind === 'tools/call' && ['wallet', 'wallet_balance'].includes(tool) ? tool + '({})' : kind;
  const id = Number.isSafeInteger(message.id) ? '   id ' + message.id : '';
  const finish = beginRequest({
    title: 'Billing · ' + name,
    route: (init.method ?? 'GET') + ' ' + url,
    send:
      (kind === 'stream' ? 'Accept text/event-stream' : kind + id + (name !== kind ? '   ' + name : '')) +
      '   ·   bearer hidden',
    why,
  });
  try {
    const response = await fetch(url, init);
    const optional = kind === 'stream' && response.status === 405;
    // Never copy provider details or consume the response body used by the SDK.
    const refusal = isHttpProblem(response)
      ? 'HTTP ' + response.status + ' · RFC 9457 problem · no tool outcome'
      : 'Billing declined this request';
    finish(
      optional ? '405 optional' : response.status,
      optional ? 'POST only. No stream needed.' : response.ok ? reply : refusal,
    );
    return response;
  } catch (error) {
    finish('STOP', 'No HTTP response');
    throw error;
  }
}

export function localCheck(title, { send, why, result, failed = false }) {
  beginRequest({ title, route: 'Local · no network', send, why })(failed ? 'FAIL' : 'OK', result);
}

const style = status =>
  status === 'WAIT' || status === '405 optional'
    ? '1;33'
    : status === 'OK' || /^2\d\d$/.test(status)
      ? '1;32'
      : '1;31';
export function requestJournal({ paint, refresh }) {
  let rows = [];
  const redraw = () => refresh?.();
  let generation = 0;
  function logger(version) {
    return {
      record(row) {
        if (version !== generation) return;
        rows.push(row);
        redraw();
      },
      redraw,
    };
  }
  function reset() {
    generation++;
    rows = [];
  }
  function list(width) {
    const head = paint('1;36', '  Agent requests') + paint('2', '   ·   select a row or /request N');
    return [
      [width >= 55 ? head : fit('  Agent requests', width)],
      [''],
      ...rows.map((row, i) => {
        const prefix = '  ' + String(i + 1).padStart(2) + '  ';
        const status = row.status.padEnd(12);
        const suffix = width > 46 ? '[ Details ]' : '';
        const room = Math.max(1, width - prefix.length - status.length - suffix.length - 1);
        return [
          prefix +
            paint(style(row.status), status) +
            paint('1', fit(row.title, room).padEnd(room)) +
            paint('1;36', suffix),
          '/request ' + (i + 1),
        ];
      }),
    ];
  }
  function details(index) {
    const lines = [paint('1;36', '  Agent requests') + paint('2', '   ·   observed in this session')];
    if (!rows.length) lines.push('', '  No events yet. Use /agent or /login.');
    for (const [i, row] of rows.entries()) {
      if (index !== undefined && index !== i) continue;
      const field = (name, value) => '    ' + paint('2', name.padEnd(9)) + value;
      lines.push(
        '',
        paint('1', '  ' + (i + 1) + '  ' + row.title) +
          '    ' +
          paint(style(row.status), row.status) +
          (row.route.startsWith('Local') ? '' : paint('2', '   ' + row.elapsed + ' ms')),
        field('Why', row.why),
        field('Route', paint('36', row.route)),
        field('Send', paint('35', row.send)),
        field('Result', paint(style(row.status), row.result)),
      );
    }
    return lines.join('\n');
  }
  return {
    list,
    details,
    reset,
    get count() {
      return rows.length;
    },
    run: operation => capture(logger(generation), operation),
    stop() {
      generation++;
      for (const row of rows)
        if (row.status === 'WAIT') {
          row.status = 'STOP';
          row.result = 'Cancelled';
        }
    },
  };
}
