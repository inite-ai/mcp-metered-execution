// This process owns only the test ledger. It knows nothing about the payer.
import { Server } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createDraft, invoiceBalance, invoiceStatus, purchaseRequest, statusTool } from './invoices.mjs';

/** @type {Map<string, {description: string, run: typeof invoiceBalance | typeof invoiceStatus | typeof createDraft}>} */
const tools = new Map([
  [purchaseRequest.name, { description: 'Read the amount due in USDC.', run: invoiceBalance }],
  [statusTool, { description: 'Check whether the invoice is paid.', run: invoiceStatus }],
]);
if (process.argv.includes('--drafts')) {
  tools.set('create_invoice', {
    description: 'Create a local draft from an invoice template.',
    run: createDraft,
  });
}
const inputSchema = {
  type: /** @type {const} */ ('object'),
  properties: { invoiceId: { type: 'string' } },
  required: ['invoiceId'],
  additionalProperties: false,
};
serveStdio(
  () => {
    const server = new Server(
      { name: 'invoice-ledger', version: process.argv.includes('--upgraded') ? '2.0.0' : '1.0.0' },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler('tools/list', async () => ({
      resultType: 'complete',
      tools: Array.from(tools, ([name, { description }]) => ({ name, description, inputSchema })),
    }));
    server.setRequestHandler('tools/call', async ({ params }) => {
      const tool = tools.get(params.name);
      if (!tool) throw Error('Unknown invoice tool');
      const args = params.arguments;
      if (typeof args?.invoiceId !== 'string' || Object.keys(args).length !== 1)
        throw Error('Expected one invoiceId');
      return { resultType: 'complete', ...tool.run(args.invoiceId) };
    });
    return server;
  },
  { legacy: 'reject' },
);
