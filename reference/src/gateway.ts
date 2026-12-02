/**
 * The gateway case: an executor whose tools live on another MCP server.
 * Programs run here, beside the gateway; each nested call is an ordinary
 * `tools/call` to the upstream server, made with the gateway's connection.
 *
 * A real gateway must make each upstream call with the caller's authority,
 * not its own (the draft's "Gateways" paragraph). This one fronts a server
 * that answers openly, so there is one authority and nothing to confuse.
 */
import { loadQuickJS } from './quickjs.ts'
import type { Client } from '@modelcontextprotocol/client'
import { MeteredExecutor, type ExecutorSettings, type HostTool, type ToolResult } from './engine.ts'
import { effectOf } from './server.ts'

export interface UpstreamTool {
  name: string
  description?: string
  inputSchema: unknown
  outputSchema?: unknown
  annotations?: Parameters<typeof effectOf>[0]
}

export async function upstreamExecutor(client: Client, settings: ExecutorSettings): Promise<{ executor: MeteredExecutor; tools: UpstreamTool[] }> {
  const tools: UpstreamTool[] = []
  let cursor: string | undefined
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined)
    tools.push(...(page.tools as UpstreamTool[]))
    cursor = page.nextCursor
  } while (cursor)

  const host = new Map<string, HostTool>()
  for (const t of tools)
    host.set(t.name, {
      // The upstream server's annotations are its own statement about its own tools; the gateway enforces them as given.
      effect: effectOf(t.annotations),
      call: async (args, signal): Promise<ToolResult> => {
        const r = await client.callTool({ name: t.name, arguments: args }, { signal })
        return { content: r.content as unknown[], structuredContent: r.structuredContent, isError: r.isError === true }
      },
    })
  return { executor: new MeteredExecutor(settings, (name) => host.get(name), loadQuickJS), tools }
}
