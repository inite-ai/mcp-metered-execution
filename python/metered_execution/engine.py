"""Metered execution, without the protocol: a program, a grant, a budget in;
an output and a receipt out. `server.py` puts it on the wire.

Here: the check before anything runs, and the executions that are kept.
The sandbox and the receipt are `execution.py`.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any

from .execution import Execution
from .model import DIMENSIONS, EFFECTS, NUMERIC, TRACES, Admitted, ExecutionRejected, HostTool, Settings, micros, utf8

Resolve = Callable[[str], HostTool | None]


def _admit_tools(params: dict[str, Any], settings: Settings, resolve: Resolve) -> dict[str, HostTool]:
    """The grant against the tools the caller may call: every tool known, every class granted."""
    granted = params["grant"].get("effects") or ["read"]
    not_offered = [e for e in granted if e not in settings.effects]
    if not_offered:
        raise ExecutionRejected("effect_not_offered", f"Not offered: {', '.join(not_offered)}.", {"effects": not_offered})

    tools: dict[str, HostTool] = {}
    unknown: list[str] = []
    overreach: list[dict[str, str]] = []
    for name in params["grant"]["tools"]:
        tool = resolve(name)
        if tool is None:
            unknown.append(name)
        elif tool.effect not in granted:
            overreach.append({"name": name, "effect": tool.effect})
        else:
            tools[name] = tool
    if unknown:
        raise ExecutionRejected("unknown_tool", f"Unknown tools: {', '.join(unknown)}.", {"tools": unknown})
    if overreach:
        listed = ", ".join(f"{t['name']} ({t['effect']})" for t in overreach)
        raise ExecutionRejected("effect_not_granted", f"The grant's effects do not cover: {listed}.", {"tools": overreach})
    return tools


def admit(params: dict[str, Any], settings: Settings, resolve: Resolve) -> Admitted:
    """The check that happens before anything runs. It raises ExecutionRejected, or
    answers what the execution may do: nothing in between, and nothing has run."""
    if params["runtime"] != "javascript":
        raise ExecutionRejected("unknown_runtime", f'Runtime "{params["runtime"]}" is not offered.')
    if len(utf8(params["program"])) > settings.max_program_bytes:
        raise ExecutionRejected("program_too_large", f"The program exceeds {settings.max_program_bytes} bytes.")
    tools = _admit_tools(params, settings, resolve)

    budget = params.get("budget") or {}
    cost_dim = settings.dimensions.get("cost")
    strangers = [k for k in budget if k not in DIMENSIONS or k not in settings.dimensions]
    if strangers:
        raise ExecutionRejected("unsupported_dimension", f"Not metered here: {', '.join(strangers)}.", {"dimensions": strangers})

    limit: dict[str, int] = {}
    for d in NUMERIC:
        dim = settings.dimensions[d]
        asked = budget.get(d)
        if asked is not None and (isinstance(asked, bool) or not isinstance(asked, (int, float)) or asked != asked or asked < 0 or asked == float("inf")):
            raise ExecutionRejected("unsupported_dimension", f"budget.{d} must be a non-negative number.", {"dimensions": [d]})
        limit[d] = int(min(asked if asked is not None else dim.get("default", dim["max"]), dim["max"]))

    cost_limit = 0
    if cost_dim:
        asked = budget.get("cost")
        if asked is not None and (not isinstance(asked, dict) or asked.get("currency") != cost_dim["currency"]):
            raise ExecutionRejected("unsupported_dimension", f"Cost is metered in {cost_dim['currency']}.", {"dimensions": ["cost"]})
        want = micros(asked.get("amount")) if asked is not None else micros(cost_dim.get("default", cost_dim["max"]))
        cost_limit = min(want, micros(cost_dim["max"]))

    trace = params.get("trace") or "digest"
    if trace not in TRACES:
        raise ExecutionRejected("invalid_params", f'Trace "{trace}" is not one of {", ".join(TRACES)}.')
    return Admitted(tools=tools, limit=limit, cost_limit=cost_limit, trace=trace)


class MeteredExecutor:
    """Runs programs and keeps what happened to them, by caller."""

    def __init__(self, settings: Settings) -> None:
        for d in NUMERIC:
            if d not in settings.dimensions:
                raise ValueError(f"settings.dimensions needs {d}")
        if any(e not in EFFECTS for e in settings.effects):
            raise ValueError("settings.effects names an unknown class")
        self.settings = settings
        self._store: dict[tuple[str, str], tuple[Execution, list[float]]] = {}

    def capability(self) -> dict[str, Any]:
        return self.settings.capability()

    def _sweep(self) -> None:
        now = time.monotonic()
        for key in [k for k, (_, expires) in self._store.items() if expires and expires[0] <= now]:
            del self._store[key]

    def get(self, execution_id: str, caller: str) -> dict[str, Any]:
        self._sweep()
        held = self._store.get((caller, execution_id))
        if held is None:
            raise ExecutionRejected("unknown_execution", f'No execution "{execution_id}".')
        return held[0].snapshot()

    async def run(self, params: dict[str, Any], caller: str, resolve: Resolve) -> dict[str, Any]:
        """Everything that can reject the request happens before this first yields.
        A cancelled request still ends with a receipt, read with `get`."""
        admitted = admit(params, self.settings, resolve)
        self._sweep()
        key = (caller, params["executionId"])
        if key in self._store:
            raise ExecutionRejected("duplicate_execution", f'Execution "{params["executionId"]}" already exists. Read it with execution/get.')
        execution = Execution(params, admitted, self.settings)
        expires: list[float] = []
        self._store[key] = (execution, expires)
        try:
            return await execution.run()
        finally:
            expires.append(time.monotonic() + self.settings.receipt_ttl_ms / 1000)
