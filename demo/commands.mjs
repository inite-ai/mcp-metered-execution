/** @type {Array<[name: string, description: string, argument?: string]>} */
export const commands = [
  ['agent', 'Sign in and read the agent wallet', '[register]'],
  ['demo', 'Run a fresh purchase and walk through the trace'],
  ['trace', 'Switch between slides and the detailed trace'],
  ['recovery', 'Jump to the recorded operationKey lookup'],
  ['check', 'Verify the Base snapshot offline'],
  ['login', 'INITE Auth · wallet:pay consent and wallet balance'],
  ['cancel', 'Cancel the pending sign-in or balance request'],
  ['wallet', 'Refresh the active wallet balance'],
  ['requests', 'Browse Auth and Billing exchanges'],
  ['request', 'Inspect an agent exchange', 'N'],
  ['whoami', 'Show this session and the last wallet reading'],
  ['logout', 'Forget the local authorization and wallet'],
  ['fork', 'Run the paid call on a local Base fork'],
  ['proposals', 'Discuss recovery over MCP without a live run', '[N]'],
  ['scenarios', 'Browse five groups of cases', '[1–5]'],
  ['run', 'Run N, N-M, 9d, scope, held, 9457, all or 13 rpc', 'N'],
  ['case', 'Show expected and observed results', 'N'],
  ['coverage', 'View this session’s results'],
  ['limits', 'Show observed limitations'],
  ['failures', 'List failed runs'],
  ['roles', 'See who participates and what each party does'],
  ['steps', 'See the timeline for the last run'],
  ['step', 'Jump to a step by number', 'N'],
  ['next', 'Advance one screen'],
  ['back', 'Return to the previous screen'],
  ['mcp', 'Show captured MCP JSON for a step', '[N]'],
  ['ru', 'Пояснение к текущему или указанному шагу', '[N]'],
  ['inspect', 'Inspect this step or a numbered step', '[N]'],
  ['note', 'Add a multiline note to this session', 'TEXT'],
  ['notes', 'Review session notes'],
  ['save', 'Save the recovered buyer bundle', 'FILE'],
  ['guide', 'Инструкция и сценарий выступления', '[N]'],
  ['help', 'Show all commands'],
  ['clear', 'Return to the start screen'],
  ['exit', 'Close the console'],
];

export function suggestions(input) {
  if (!/^\/\w*$/.test(input)) return [];
  const prefix = input.slice(1).toLowerCase();
  const hits = commands.filter(([name]) => name.startsWith(prefix));
  return hits.sort(([a], [b]) => Number(b === prefix) - Number(a === prefix));
}

export function page(value, total) {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > total)
    throw Error('Choose a number from 1 to ' + total + '.');
  return Number(value) - 1;
}

export function parseCommand(line, fallback) {
  const [, name, arg = ''] = /^\/?(\S*)(?:\s+(.+))?$/s.exec(line.trim());
  const command = name.toLowerCase() || fallback;
  if (command !== 'note' && /[\n\r]/.test(line.trim()))
    throw Error('One command at a time. Use /note for multiline text.');
  if (command === 'agent' && arg && arg !== 'register') throw Error('Use /agent or /agent register.');

  if (
    arg &&
    ![
      'agent',
      'mcp',
      'ru',
      'request',
      'step',
      'guide',
      'save',
      'note',
      'inspect',
      'run',
      'case',
      'scenarios',
      'proposals',
    ].includes(command)
  )
    throw Error('Unexpected arguments for /' + command);

  return { command, arg };
}
