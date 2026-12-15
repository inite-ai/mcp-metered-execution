import { stripVTControlCharacters } from 'node:util';
import { cells, glyphs } from './text.mjs';

// Compact labels belong to the navigation only. The full step title and
// evidence stay in the reading pane, including when it is resized.
const labels = /** @satisfies {Record<Exclude<keyof import('../trace.mjs').Steps, 'base'>, string>} */ ({
  session: 'Agent wallet',
  discover: 'Tool catalogue',
  unpaid: 'Unpaid call',
  offer: 'Signed offer',
  authorize: 'Authorization',
  reject: 'Wrong amount',
  execute: 'Execution',
  settle: 'Lost reply',
  recover: 'Recovery',
  nonce: 'Nonce mismatch',
  toolSwap: 'Different tool',
  reprice: 'New price',
  replayAfterReprice: 'Original fee',
  invoiceId: 'Invoice ID',
  argumentsHash: 'Arguments hash',
  payee: 'Recipient',
  price: 'Quoted fee',
  answer: 'Tool result',
  signature: 'Signature',
  verify: 'Final proof',
});

const chapters = {
  session: 'Purchase',
  execute: 'Delivery & recovery',
  invoiceId: 'Evidence checks',
};
const railWidth = 28;
const measure = line => {
  let width = 0;
  for (const { segment } of glyphs(stripVTControlCharacters(line))) width += cells(segment);
  return width;
};

/** @param {{names: string[], index: number}} selection */
export function outline(selection, { width, height, paint }) {
  if (!selection || width < 79 + railWidth || height < selection.names.length) return;
  const { names, index } = selection;
  const expanded = height >= names.length + 5;
  const rows = [];
  if (!expanded && height > names.length)
    rows.push([paint('1', '  Steps') + paint('2', '          /step N')]);
  names.forEach((name, i) => {
    if (expanded && chapters[name]) {
      if (i) rows.push(['']);
      rows.push([paint('1', '  ' + chapters[name])]);
    }
    const label = labels[name];
    const number = String(i + 1).padStart(2, '0');
    const text =
      i === index ? paint('1;36', '› ' + number + '  ' + label) : paint('2', '  ' + number + '  ' + label);
    rows.push([text, '/step ' + (i + 1)]);
  });
  const pane = width - railWidth;
  /** @param {string[]} lines @param {import('./mouse.mjs').Link[]} links */
  function attach(lines, links) {
    const gutter = paint('90', '│');
    for (const [y, [text, command]] of rows.entries()) {
      const space = pane - measure(lines[y]);
      if (space < 0) continue;
      lines[y] += ' '.repeat(space) + gutter + '  ' + text;
      if (command) links.push([y, pane + 3, width, command]);
    }
  }
  return { pane, attach };
}
