/**
 * The extension on an MCP server built with the official TypeScript SDK:
 * the capability, `execution/run`, `execution/get`, and one way to register a
 * tool so that `tools/call` and programs reach the same handler.
 */
import { McpServer, MissingRequiredClientCapabilityError, ProtocolError, type ServerContext, type ToolAnnotations } from '@modelcontextprotocol/server'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { EXTENSION_ID, ExecutionRejected, MeteredExecutor, type Effect, type Executor, type ExecutorSettings, type HostTool, type RunParams, type Simulated, type ToolResult } from './engine.ts'
import { IsolatedExecutor } from './isolated.ts'
import { PreparedCalls, type Transaction } from './prepared.ts'
import { StandingGrants } from './standing.ts'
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
const Money = z.object({ amount: z.string(), currency: z.string() })
export const GrantParamsSchema = RunParamsSchema.omit({ executionId: true, input: true }).extend({
  standingId: z.string().min(1).max(128),
  window: z.object({ ms: z.number().int().positive(), runs: z.number().int().positive(), cost: Money.optional() }),
  validUntil: z.string().optional(),
})
export const WakeParamsSchema = z.object({
  standingId: z.string().min(1).max(128),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  event: z.object({ eventId: z.string().min(1).max(256), name: z.string().optional(), data: z.unknown().optional() }),
})
export const StandingParamsSchema = z.object({ standingId: z.string().min(1).max(128) })
export const GetParamsSchema = z.object({ executionId: z.string().min(1).max(128) })
export const CommitParamsSchema = z.object({ executionId: z.string().min(1).max(128), prepared: z.string().min(1).max(32).optional(), hash: z.string().regex(/^[0-9a-f]{64}$/) })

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
  /** The call without its effect: what it would return, and a version of the state that rests on. See HostTool.simulate. */
  simulate?: (args: z.infer<S>, extra: { signal: AbortSignal; scratch: Map<string, unknown>; tx?: unknown }) => Simulated | Promise<Simulated>
}

/** The facade's own tool names: a program cannot reach them. */
const FACADE = ['run_program', 'get_execution', 'commit_prepared']

interface Registered {
  config: MeteredToolConfig<z.ZodType<Record<string, unknown>>>
  handler: (args: never, extra: { signal: AbortSignal; tx?: unknown }) => ToolResult | Promise<ToolResult>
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
  /** Executions that an event starts: see standing.ts. */
  readonly standing: StandingGrants
  readonly #atomic: boolean
  readonly #tools = new Map<string, HostTool>()
  readonly #registered = new Map<string, Registered>()

  constructor(
    settings: ExecutorSettings,
    /** Who is asking. Executions are kept per caller. */
    readonly callerOf: (ctx: ServerContext) => string = (ctx) => ctx.http?.authInfo?.clientId ?? 'anonymous',
    /** `isolated` runs each program on its own thread (see isolated.ts). A server that serves anything else wants it. */
    options: { isolated?: boolean; /** The server's own transaction: with it a list of prepared calls commits all or nothing. Handlers get its `tx`. */ transaction?: Transaction; /** The clock standing grants count their windows by. */ now?: () => number } = {},
  ) {
    const resolve = (name: string) => this.#tools.get(name)
    this.executor = options.isolated ? new IsolatedExecutor(settings, resolve, threadFromFile) : new MeteredExecutor(settings, resolve, loadQuickJS)
    this.prepared = new PreparedCalls(this.executor, resolve, options.transaction)
    this.standing = new StandingGrants(this.executor, resolve, { now: options.now })
    this.#atomic = options.transaction !== undefined
  }

  /**
   * Declares the capability and registers the extension's methods and every tool on `mcp`.
   *
   * `facade` also registers the extension as three ordinary tools, for clients that cannot declare
   * an extension or call a method of their own. There the model writes the whole request, so it is
   * not given the grant to write: the server fixes it. Read tools may be called; every other tool
   * may only be prepared. A write then happens through `commit_prepared`, a tool call like any
   * other, which the host can show and ask about one exact action at a time.
   */
  attach(mcp: McpServer, options: { facade?: boolean } = {}): McpServer {
    // `commit` says what a commit of a whole list is here: one transaction, or a check followed by the calls in order.
    mcp.server.registerCapabilities({ extensions: { [EXTENSION_ID]: { ...this.executor.capability(), commit: this.#atomic ? 'atomic' : 'checked', standing: true } } } as never)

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
      guarded(ctx, async () => ({ resultType: 'complete', ...(await this.#commit(params, { caller: this.callerOf(ctx), signal: ctx.mcpReq.signal })) })),
    )
    // Standing grants: the decision made once, and the events that then start a run with nobody there.
    const who = (ctx: ServerContext) => ({ caller: this.callerOf(ctx), signal: ctx.mcpReq.signal })
    mcp.server.setRequestHandler('execution/grant', { params: GrantParamsSchema }, (params, ctx) => guarded(ctx, () => ({ resultType: 'complete', ...this.standing.grant(params, who(ctx)) })))
    mcp.server.setRequestHandler('execution/wake', { params: WakeParamsSchema }, (params, ctx) => guarded(ctx, async () => ({ resultType: 'complete', ...(await this.standing.wake(params, who(ctx))) })))
    mcp.server.setRequestHandler('execution/revoke', { params: StandingParamsSchema }, (params, ctx) => guarded(ctx, () => ({ resultType: 'complete', ...this.standing.revoke(params.standingId, who(ctx)) })))
    mcp.server.setRequestHandler('execution/pending', { params: StandingParamsSchema }, (params, ctx) =>
      guarded(ctx, async () => ({ resultType: 'complete', pending: await this.standing.prepared(params.standingId, who(ctx)) })),
    )
    if (options.facade) this.#facade(mcp)
    for (const [name, { config, handler }] of this.#registered)
      mcp.registerTool(
        name,
        { description: config.description, inputSchema: config.inputSchema as never, annotations: config.annotations },
        (async (args: never, ctx: ServerContext) => handler(args, { signal: ctx.mcpReq.signal })) as never,
      )
    return mcp
  }

  /** One prepared call when `prepared` names it; without it, the whole list under `receipt.preparedHash`. */
  #commit(params: z.infer<typeof CommitParamsSchema>, who: { caller: string; signal?: AbortSignal }) {
    return params.prepared === undefined ? this.prepared.commitAll(params, who) : this.prepared.commit({ ...params, prepared: params.prepared }, who)
  }

  #facade(mcp: McpServer): void {
    const answer = async (work: () => unknown): Promise<ToolResult> => {
      try {
        const value = await work()
        return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value }
      } catch (e) {
        if (!(e instanceof ExecutionRejected)) throw e
        const refused = { reason: e.reason, message: e.message, ...e.data }
        return { isError: true, content: [{ type: 'text', text: JSON.stringify(refused) }], structuredContent: refused }
      }
    }
    const names = () => [...this.#tools.keys()].filter((n) => !FACADE.includes(n))
    const who = (ctx: ServerContext) => ({ caller: this.callerOf(ctx), signal: ctx.mcpReq.signal })
    mcp.registerTool(
      'run_program',
      {
        description:
          'Runs a JavaScript program on the server, next to its tools, and returns the output and a receipt of every call made. ' +
          'The program is an ES module: `export default async ({ tools, input }) => ...`. `await tools.call(name, args)` calls a read-only tool and resolves to its result ' +
          '(`structuredContent`, `content`, `isError`). A tool that changes something cannot be called: `await tools.prepare(name, args)` records the exact call and resolves to `{ prepared, hash }`; ' +
          'nothing changes until `commit_prepared` is called with them. Use it to read many things and compute, without each result passing through the conversation.',
        inputSchema: z.object({ program: z.string(), input: z.unknown().optional() }) as never,
        annotations: { readOnlyHint: true },
      },
      (async ({ program, input }: { program: string; input?: unknown }, ctx: ServerContext) =>
        answer(() => {
          const tools: RunParams['grant']['tools'] = {}
          for (const n of names()) tools[n] = this.#tools.get(n)!.effect === 'read' ? {} : { prepare: true }
          return this.executor.run({ executionId: randomUUID(), runtime: 'javascript', program, input, grant: { effects: ['read'], tools }, trace: 'digest' }, who(ctx))
        })) as never,
    )
    mcp.registerTool(
      'get_execution',
      { description: 'The state and receipt of an execution started with run_program.', inputSchema: GetParamsSchema as never, annotations: { readOnlyHint: true } },
      (async ({ executionId }: { executionId: string }, ctx: ServerContext) => answer(() => this.executor.get(executionId, this.callerOf(ctx)))) as never,
    )
    mcp.registerTool(
      'commit_prepared',
      {
        description:
          'Makes calls that a program prepared, exactly as they are in the receipt, once. With `prepared` and that call\'s `hash`: one call. Without `prepared`, with `receipt.preparedHash`: the whole list, checked first and refused whole (`stale`) if what it was prepared on has changed. ' +
          'Repeating it changes nothing and answers what the first call did (`replayed: true`).',
        inputSchema: CommitParamsSchema as never,
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      },
      (async (params: z.infer<typeof CommitParamsSchema>, ctx: ServerContext) => answer(() => this.#commit(params, who(ctx)))) as never,
    )
  }

  /** Defines a tool once: `tools/call` and programs run the same handler, under the class its annotations state. */
  tool<S extends z.ZodType<Record<string, unknown>>>(
    name: string,
    config: MeteredToolConfig<S>,
    handler: (args: z.infer<S>, extra: { signal: AbortSignal; tx?: unknown }) => ToolResult | Promise<ToolResult>,
  ): void {
    this.#registered.set(name, { config, handler: handler as Registered['handler'] })
    this.#tools.set(name, {
      effect: effectOf(config.annotations),
      requiresApproval: config.requiresApproval,
      price: config.price,
      atomic: config.atomic,
      ...(config.simulate
        ? {
            simulate: async (args: Record<string, unknown>, signal: AbortSignal, scratch: Map<string, unknown>, tx?: unknown) => {
              const parsed = config.inputSchema.safeParse(args)
              if (!parsed.success) return { result: { isError: true, content: [{ type: 'text', text: `Invalid arguments for ${name}: ${parsed.error.message}` }] } }
              return config.simulate!(parsed.data, { signal, scratch, tx })
            },
          }
        : {}),
      // Bad arguments are a tool execution error, as for tools/call: the program can read it and try again.
      call: async (args, signal, tx) => {
        const parsed = config.inputSchema.safeParse(args)
        if (!parsed.success) return { isError: true, content: [{ type: 'text', text: `Invalid arguments for ${name}: ${parsed.error.message}` }] }
        return handler(parsed.data, { signal, tx })
      },
    })
  }
}
