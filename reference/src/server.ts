/**
 * The extension on an MCP server built with the official TypeScript SDK:
 * the capability, `execution/run`, `execution/get`, and one way to register a
 * tool so that `tools/call` and programs reach the same handler.
 */
import { McpServer, MissingRequiredClientCapabilityError, ProtocolError, type ServerContext, type ToolAnnotations } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { EXTENSION_ID, ExecutionRejected, MeteredExecutor, type Effect, type Executor, type ExecutorSettings, type HostTool, type ToolResult } from './engine.ts'
import { IsolatedExecutor } from './isolated.ts'
import { PreparedCalls } from './prepared.ts'
import { loadQuickJS } from './quickjs.ts'
import { threadFromFile } from './spawn.ts'

const INVALID_PARAMS = -32602

export const RunParamsSchema = z.object({
  executionId: z.string().min(1).max(128),
  runtime: z.string(),
  program: z.string(),
  input: z.unknown().optional(),
  grant: z.object({
    effects: z.array(z.enum(['read', 'write', 'destructive'])).optional(),
    tools: z.record(z.string(), z.object({ maxCalls: z.number().int().nonnegative().optional(), approved: z.boolean().optional(), prepare: z.boolean().optional() })),
  }),
  budget: z.record(z.string(), z.unknown()).optional(),
  trace: z.enum(['none', 'digest', 'full']).optional(),
})
export const GetParamsSchema = z.object({ executionId: z.string().min(1).max(128) })
export const CommitParamsSchema = z.object({ executionId: z.string().min(1).max(128), prepared: z.string().min(1).max(32), hash: z.string().regex(/^[0-9a-f]{64}$/) })

/** The class a server enforces agrees with the annotations it publishes; no annotations means destructive. */
export function effectOf(a: ToolAnnotations | undefined): Effect {
  if (a?.readOnlyHint === true) return 'read'
  return a?.destructiveHint === false ? 'write' : 'destructive'
}

export interface MeteredToolConfig<S extends z.ZodType<Record<string, unknown>>> {
  description?: string
  inputSchema: S
  annotations?: ToolAnnotations
  requiresApproval?: boolean
  price?: string
  atomic?: boolean
}

interface Registered {
  config: MeteredToolConfig<z.ZodType<Record<string, unknown>>>
  handler: (args: never, extra: { signal: AbortSignal }) => ToolResult | Promise<ToolResult>
}

/**
 * One instance holds the tools, the executor and the stored executions. It can serve any number of servers:
 * call `attach` on each before connecting. Behind `createMcpHandler`, which builds a server per request,
 * create the instance once and attach it inside the factory.
 */
export class MeteredExecution {
  readonly id = EXTENSION_ID
  readonly executor: Executor
  readonly prepared: PreparedCalls
  readonly #tools = new Map<string, HostTool>()
  readonly #registered = new Map<string, Registered>()

  constructor(
    settings: ExecutorSettings,
    /** Who is asking. Executions are kept per caller. */
    readonly callerOf: (ctx: ServerContext) => string = (ctx) => ctx.http?.authInfo?.clientId ?? 'anonymous',
    /** `isolated` runs each program on its own thread (see isolated.ts). A server that serves anything else wants it. */
    options: { isolated?: boolean } = {},
  ) {
    const resolve = (name: string) => this.#tools.get(name)
    this.executor = options.isolated ? new IsolatedExecutor(settings, resolve, threadFromFile) : new MeteredExecutor(settings, resolve, loadQuickJS)
    this.prepared = new PreparedCalls(this.executor, resolve)
  }

  /** Declares the capability and registers `execution/run`, `execution/get` and every tool on `mcp`. */
  attach(mcp: McpServer): McpServer {
    mcp.server.registerCapabilities({ extensions: { [EXTENSION_ID]: this.executor.capability() } } as never)

    const guarded = async <T>(ctx: ServerContext, work: () => T | Promise<T>): Promise<T> => {
      const declared = ((ctx.mcpReq.envelope as Record<string, unknown> | undefined)?.['io.modelcontextprotocol/clientCapabilities'] ?? mcp.server.getClientCapabilities()) as
        | { extensions?: Record<string, unknown> }
        | undefined
      if (!declared?.extensions?.[EXTENSION_ID]) throw new MissingRequiredClientCapabilityError({ requiredCapabilities: { extensions: { [EXTENSION_ID]: {} } } } as never)
      try {
        return await work()
      } catch (e) {
        if (e instanceof ExecutionRejected) throw new ProtocolError(INVALID_PARAMS, e.message, { reason: e.reason, ...e.data })
        throw e
      }
    }
    mcp.server.setRequestHandler('execution/run', { params: RunParamsSchema }, (params, ctx) =>
      guarded(ctx, async () => ({ resultType: 'complete', ...(await this.executor.run(params, { caller: this.callerOf(ctx), signal: ctx.mcpReq.signal })) })),
    )
    mcp.server.setRequestHandler('execution/get', { params: GetParamsSchema }, (params, ctx) =>
      guarded(ctx, () => ({ resultType: 'complete', ...this.executor.get(params.executionId, this.callerOf(ctx)) })),
    )
    mcp.server.setRequestHandler('execution/commit', { params: CommitParamsSchema }, (params, ctx) =>
      guarded(ctx, async () => ({ resultType: 'complete', ...(await this.prepared.commit(params, { caller: this.callerOf(ctx), signal: ctx.mcpReq.signal })) })),
    )
    for (const [name, { config, handler }] of this.#registered)
      mcp.registerTool(
        name,
        { description: config.description, inputSchema: config.inputSchema as never, annotations: config.annotations },
        (async (args: never, ctx: ServerContext) => handler(args, { signal: ctx.mcpReq.signal })) as never,
      )
    return mcp
  }

  /** Defines a tool once: `tools/call` and programs run the same handler, under the class its annotations state. */
  tool<S extends z.ZodType<Record<string, unknown>>>(
    name: string,
    config: MeteredToolConfig<S>,
    handler: (args: z.infer<S>, extra: { signal: AbortSignal }) => ToolResult | Promise<ToolResult>,
  ): void {
    this.#registered.set(name, { config, handler: handler as Registered['handler'] })
    this.#tools.set(name, {
      effect: effectOf(config.annotations),
      requiresApproval: config.requiresApproval,
      price: config.price,
      atomic: config.atomic,
      // Bad arguments are a tool execution error, as for tools/call: the program can read it and try again.
      call: async (args, signal) => {
        const parsed = config.inputSchema.safeParse(args)
        if (!parsed.success) return { isError: true, content: [{ type: 'text', text: `Invalid arguments for ${name}: ${parsed.error.message}` }] }
        return handler(parsed.data, { signal })
      },
    })
  }
}
