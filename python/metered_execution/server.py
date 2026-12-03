"""The extension on a server built with the official Python SDK (`MCPServer`):
the capability, `execution/run`, `execution/get`.

A program reaches the server's own tools: the ones registered with
`@server.tool`, under the effect class their published annotations state.
A nested call goes through `MCPServer.call_tool`, as a direct `tools/call` does.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any, Literal

from mcp.server.context import ServerRequestContext
from mcp.server.extension import Extension, MethodBinding
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.context import Context
from mcp.server.mcpserver.server import require_client_extension
from mcp.shared.exceptions import MCPError
from mcp_types import INVALID_PARAMS, InputRequiredResult, RequestParams
from mcp_types._types import MCPModel
from pydantic import Field

from .engine import MeteredExecutor
from .model import EXTENSION_ID, ExecutionRejected, HostTool, Settings, ToolResult


class ToolGrant(MCPModel):
    max_calls: int | None = Field(default=None, ge=0)
    approved: bool | None = None


class Grant(MCPModel):
    effects: list[Literal["read", "write", "destructive"]] | None = None
    tools: dict[str, ToolGrant]


class RunParams(RequestParams):
    execution_id: str = Field(min_length=1, max_length=128)
    runtime: str
    program: str
    input: Any = None
    grant: Grant
    budget: dict[str, Any] | None = None
    trace: Literal["none", "digest", "full"] | None = None


class GetParams(RequestParams):
    execution_id: str = Field(min_length=1, max_length=128)


@dataclass
class ToolPolicy:
    """What the server holds a tool to beyond its annotations."""

    requires_approval: bool = False
    price: str | None = None
    atomic: bool = False


def effect_of(annotations: Any) -> str:
    """The class a server enforces agrees with the annotations it publishes; no annotations means destructive."""
    if annotations is not None and annotations.read_only_hint is True:
        return "read"
    return "write" if annotations is not None and annotations.destructive_hint is False else "destructive"


def _caller(ctx: ServerRequestContext[Any, Any]) -> str:
    try:
        from mcp.server.auth.middleware.auth_context import get_access_token

        token = get_access_token()
    except Exception:  # no authorization configured on this server
        token = None
    return token.client_id if token is not None else "anonymous"


class MeteredExecution(Extension):
    """Pass to `MCPServer(extensions=[...])`, then call `serve(server)` once.

    `caller_of` says who is asking: executions are kept per caller. `offered`
    says whether this caller may hand a tool to a program at all; a tool it
    refuses is unknown to the grant. `policy` gives tools a price, an approval
    requirement or atomicity.
    """

    identifier = EXTENSION_ID

    def __init__(
        self,
        settings: Settings,
        *,
        caller_of: Callable[[ServerRequestContext[Any, Any]], str] = _caller,
        offered: Callable[[str, ServerRequestContext[Any, Any]], bool] = lambda name, ctx: True,
        policy: dict[str, ToolPolicy] | None = None,
    ) -> None:
        self.executor = MeteredExecutor(settings)
        self._caller_of = caller_of
        self._offered = offered
        self._policy = policy or {}
        self._server: MCPServer | None = None

    def serve(self, server: MCPServer) -> MCPServer:
        self._server = server
        return server

    def settings(self) -> dict[str, Any]:
        return self.executor.capability()

    def methods(self) -> Sequence[MethodBinding]:
        return (
            MethodBinding(method="execution/run", params_type=RunParams, handler=self._run),
            MethodBinding(method="execution/get", params_type=GetParams, handler=self._get),
        )

    def _host_tool(self, name: str, annotations: Any, ctx: ServerRequestContext[Any, Any]) -> HostTool:
        server = self._server
        assert server is not None

        async def call(args: dict[str, Any]) -> ToolResult:
            try:
                result = await server.call_tool(name, args, Context(request_context=ctx, mcp_server=server))
            except MCPError:
                raise
            except Exception as e:  # what tools/call answers as a result with isError
                return {"isError": True, "content": [{"type": "text", "text": str(e)}]}
            if isinstance(result, InputRequiredResult):
                raise RuntimeError(f'"{name}" asked for input, which a program cannot give.')
            return result.model_dump(by_alias=True, mode="json", exclude_none=True)

        policy = self._policy.get(name, ToolPolicy())
        return HostTool(effect=effect_of(annotations), call=call, requires_approval=policy.requires_approval, price=policy.price, atomic=policy.atomic)

    async def _run(self, ctx: ServerRequestContext[Any, Any], params: RunParams) -> dict[str, Any]:
        require_client_extension(ctx, EXTENSION_ID)
        if self._server is None:
            raise RuntimeError("MeteredExecution.serve(server) was not called.")
        asked = params.model_dump(by_alias=True, exclude_none=True, exclude={"meta"})
        if "input" in params.model_fields_set:
            asked["input"] = params.input
        listed = {t.name: t for t in await self._server.list_tools()}

        def resolve(name: str) -> HostTool | None:
            tool = listed.get(name)
            if tool is None or not self._offered(name, ctx):
                return None
            return self._host_tool(name, tool.annotations, ctx)

        try:
            return {"resultType": "complete", **await self.executor.run(asked, self._caller_of(ctx), resolve)}
        except ExecutionRejected as e:
            raise MCPError(INVALID_PARAMS, e.message, {"reason": e.reason, **e.data}) from None

    async def _get(self, ctx: ServerRequestContext[Any, Any], params: GetParams) -> dict[str, Any]:
        require_client_extension(ctx, EXTENSION_ID)
        try:
            return {"resultType": "complete", **self.executor.get(params.execution_id, self._caller_of(ctx))}
        except ExecutionRejected as e:
            raise MCPError(INVALID_PARAMS, e.message, {"reason": e.reason, **e.data}) from None
