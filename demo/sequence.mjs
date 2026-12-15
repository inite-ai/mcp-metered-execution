// The buyer addresses one MCP server. The gateway and stdio worker are
// implementation details of that server, visible in /inspect and /mcp.
const routes = {
  session: 'AGENT HOST ── test grant ──▶ INITE BILLING WALLET',
  discover: 'AGENT HOST ── server/discover + tools/list ──▶ MCP SERVER',
  unpaid: 'AGENT HOST ── tools/call · no payment ──▶ MCP SERVER',
  offer: 'AGENT HOST ── verify seller signature locally',
  authorize: 'AGENT HOST ◀── authorization ── INITE BILLING WALLET',
  reject: 'AGENT HOST ── altered copy ──▶ PAID MCP SERVER',
  nonce: 'AGENT HOST ── new key + old signature ──▶ PAID MCP SERVER',
  toolSwap: 'AGENT HOST ── same payment + new tool ──▶ PAID MCP SERVER',
  reprice: 'TEST PROBE ◀── new quote ── PAID MCP SERVER',
  verify: 'BUYER ── recovered evidence ──▶ LOCAL VERIFIER',
};

/** @param {{name: keyof import('./trace.mjs').Steps, rpcId?:number}} step */
export function sequence(step, { paint, width }) {
  const who = paint('2', '  Who    ');
  if (Object.hasOwn(routes, step.name)) return [who + paint('36', routes[step.name])];

  const span = Math.max(42, Math.min(width - 31, 72));
  const headers = who + paint('1;36', 'AGENT HOST'.padEnd(span) + 'PAID MCP SERVER');
  const edge = (label, direction) => {
    const room = span + 1 - label.length - 4;
    const body = '─'.repeat(Math.floor(room / 2)) + ' ' + label + ' ' + '─'.repeat(Math.ceil(room / 2));
    const left = direction === 'drop' ? '✕' : direction === 'left' ? '◀' : '─';
    const right = direction === 'right' ? '▶' : '─';
    return '              │' + paint(direction === 'drop' ? '1;31' : '1;32', left + body + right) + '│';
  };
  const state = (buyer, server, color) => '         ' + paint(color, buyer.padEnd(span)) + paint('1', server);
  switch (step.name) {
    case 'execute':
      return [
        headers,
        edge('tools/call #' + step.rpcId + ' + authorization', 'right'),
        state('WAITING', 'RESULT READY', '1;33'),
      ];
    case 'settle':
      return [
        headers,
        edge('reply #' + step.rpcId + ' DROPPED · result + receipt', 'drop'),
        state('TIMEOUT', 'PAID · RESULT SAVED', '1;31'),
      ];
    case 'replayAfterReprice':
    case 'recover':
      return [
        headers,
        edge(
          step.name === 'recover'
            ? 'get-outcome #' + step.rpcId + ' · key only'
            : 'retry #' + step.rpcId + ' · same authorization',
          'right',
        ),
        edge('saved result + original receipt', 'left'),
        state('RECEIVED', 'REPLAYED · NO NEW RUN', '1;32'),
      ];
  }
}
