"""The two calls a client makes. The host sets grant and budget; the model only writes `program`."""

from __future__ import annotations

from typing import Any

from mcp.client import Client
from mcp.client.extension import ClientExtension, advertise
from mcp_types import Request
from pydantic import TypeAdapter

from .model import EXTENSION_ID

# The receipt is read as the server wrote it; a client that needs guarantees validates what it uses.
_RESULT: TypeAdapter[dict[str, Any]] = TypeAdapter(dict[str, Any])


def metered_execution() -> ClientExtension:
    """Pass in `Client(..., extensions=[metered_execution()])`."""
    return advertise(EXTENSION_ID)


async def _request(client: Client, method: str, params: dict[str, Any], timeout: float | None) -> dict[str, Any]:
    request = Request[dict[str, Any], str](method=method, params=params)
    return await client.session.send_request(request, _RESULT, request_read_timeout_seconds=timeout)


async def run_program(client: Client, params: dict[str, Any], *, timeout: float | None = None) -> dict[str, Any]:
    return await _request(client, "execution/run", params, timeout)


async def get_execution(client: Client, execution_id: str, *, timeout: float | None = None) -> dict[str, Any]:
    return await _request(client, "execution/get", {"executionId": execution_id}, timeout)
