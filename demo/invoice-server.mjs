// This process owns only the test ledger. It knows nothing about the payer.
import { Server } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { invoiceBalance, invoiceStatus, purchaseRequest, statusTool } from './invoices.mjs';

const tools = new Map([
  [purchaseRequest.name, { description: 'Read the amount due in USDC.', run: invoiceBalance }],
  [statusTool, { description: 'Check whether the invoice is paid.', run: invoiceStatus }],
]);
const inputSchema = {
  type: /** @type {const} */ ('object'),
  properties: { invoiceId: { type: 'string' } },
  required: ['invoiceId'],
  additionalProperties: false,
};
serveStdio(
  () => {
    const server = new Server({ name: 'invoice-ledger', version: '1.0.0' }, { capabilities: { tools: {} } });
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
