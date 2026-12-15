import { localCheck } from './requests.mjs';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

// INITE Auth serves OAuth. This local MCP tool exposes the verified claims
// to the console without accepting, returning or serializing a bearer token.
export async function authSession({ agent, owner, expires }) {
  const server = new McpServer({ name: 'local-session', version: '1.0.0' });
  server.registerTool(
    'auth_session',
    {
      description: 'Read the current verified identity',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      if (expires <= Date.now()) throw Error('Session expired');
      const reference = createHash('sha256')
        .update(JSON.stringify([agent, owner]))
        .digest('hex')
        .slice(0, 12);
      return {
        content: [{ type: 'text', text: reference }],
        structuredContent: { agent, owner, expires, reference },
      };
    },
  );
  const client = new Client({ name: 'paid-calls', version: '1.0.0' });
  const [host, local] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(local);
    await client.connect(host);
    localCheck('Local MCP · initialize', {
      send: 'initialize → notifications/initialized',
      why: 'Connect the console to its local session adapter.',
      result: 'In-memory transport ready',
    });
    const result = await client.callTool({ name: 'auth_session', arguments: {} });
    if (result.isError || !result.structuredContent) throw Error('Session unavailable. Sign in again.');
    const profile = /** @type {{agent:string;owner:string|null;expires:number;reference:string}} */ (
      result.structuredContent
    );
    localCheck('Local MCP · auth_session', {
      send: 'tools/call auth_session({})',
      why: 'Give the demo a reference to this identity without giving it a token.',
      result: 'Ref ' + profile.reference,
    });
    return profile;
  } finally {
    await client.close();
    await server.close();
  }
}
