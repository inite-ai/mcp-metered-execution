import { readFileSync } from 'node:fs';

// These are lookup projections for discussion, never observed server replies.
/** @typedef {{case:number,when:string,server:string,client:string,test:string,
 * lookup:{outcome:string,answer?:string,settlement?:{status:string}}}} Proposal */
/** @type {Proposal[]} */
export const proposals = JSON.parse(
  readFileSync(new URL('../../verify/fixtures/paid-recovery.json', import.meta.url), 'utf8'),
);
export const proposalFor = id => proposals.find(vector => vector.case === id);

export function proposalScreen({ names, selected, paint }) {
  const title = text => paint('1;36', '  ' + text);
  if (!selected)
    return [
      title('Paid MCP recovery   ·   protocol proposals for discussion'),
      '',
      '  Case   Scenario                       Outcome     Answer       Payment',
      ...proposals.map(({ case: id, lookup }) => {
        const { outcome, answer, settlement } = lookup;
        return (
          '  ' +
          paint('36', String(id).padEnd(7)) +
          names[id - 1].padEnd(31) +
          paint('1', outcome.padEnd(12)) +
          (answer ?? '—').padEnd(13) +
          (settlement?.status ?? '—')
        );
      }),
      '',
      '  —   Unspecified. Missing evidence never authorizes a new purchase.',
      '  /proposals 30   Read a proposal      /run 30   Observe a local test',
    ].join('\n');
  const vector = proposalFor(selected);
  const field = (label, text) => '  ' + paint('36', label.padEnd(14)) + text;
  return [
    title(selected + '   ' + names[selected - 1] + '   ·   proposal for discussion'),
    '',
    field('Problem', vector.when),
    field('Client → MCP', 'get-outcome · same operationKey · fresh RPC id'),
    '',
    title('MCP → client   ·   proposed lookup fields only'),
    ...JSON.stringify(vector.lookup, null, 2)
      .split('\n')
      .map(line => '  ' + paint('32', line)),
    '',
    field('MCP server', vector.server),
    field('Client', vector.client),
    field('Test', vector.test),
    '',
    '  Enter  list     /run ' + selected + '  local observation     /case ' + selected + '  compare',
  ].join('\n');
}
