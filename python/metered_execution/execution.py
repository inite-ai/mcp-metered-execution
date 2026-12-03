"""One execution: the program in a process of its own, the calls it makes, the
budget that stops it, and the receipt of what happened.

The interpreter is QuickJS in a child process (`sandbox.py`). Everything that
decides anything is on this side: the grant, the budget, the tools, the
record. The child asks; this side answers, and ends the child when the
execution is over, whatever the program is doing.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import anyio
from anyio.streams.buffered import BufferedByteReceiveStream

from .model import Admitted, HostTool, Settings, canonical_json, decimal, es_json, micros, sha256, utf8

SANDBOX = str(Path(__file__).with_name("sandbox.py"))
_OOM = re.compile("out of memory", re.I)


class Execution:
    def __init__(self, params: dict[str, Any], admitted: Admitted, settings: Settings) -> None:
        self._params = params
        self._admitted = admitted
        self._cost = settings.dimensions.get("cost")
        self._calls: list[dict[str, Any]] = []
        self._per_tool: dict[str, int] = {}
        self._inflight: set[int] = set()
        self._dispatched = 0
        self._spent = 0
        self._output_bytes = 0
        self._memory_peak = 0
        self._wall_ms = 0
        self._status = "running"
        self._output: Any = None
        self._error: dict[str, Any] | None = None
        self._last_dispatched: int | None = None
        self._started = time.monotonic()
        self._deadline = self._started + admitted.limit["wallTimeMs"] / 1000
        # Set once: the execution is over whatever the program does next.
        self._ended: tuple[str, dict[str, Any] | None] | None = None
        self._stdin: Any = None
        self._lock = anyio.Lock()

    # ---- the receipt ----

    def _money(self, u: int) -> dict[str, str]:
        return {"amount": decimal(u), "currency": self._cost["currency"]}  # type: ignore[index]

    def _amounts(self, wall: int, calls: int, output: int, memory: int, cost: int) -> dict[str, Any]:
        out: dict[str, Any] = {"wallTimeMs": wall, "toolCalls": calls, "outputBytes": output, "memoryBytes": memory}
        if self._cost:
            out["cost"] = self._money(cost)
        return out

    def snapshot(self) -> dict[str, Any]:
        """The execution as it stands now: running, or finished with its receipt."""
        status, limit, trace = self._status, self._admitted.limit, self._admitted.trace
        effectful = [c for c in self._calls if c["outcome"] != "denied" and c.get("effect") != "read"]
        effects = {
            "applied": sum(c.get("applied") == "yes" for c in effectful),
            "unknown": sum(c.get("applied") == "unknown" for c in effectful),
            "notApplied": sum(c.get("applied") == "no" for c in effectful),
        }
        receipt: dict[str, Any] = {}
        if status != "running":
            if status == "completed":
                receipt["disposition"] = "completed"
            elif self._dispatched == 0:
                receipt["disposition"] = "not_executed"
            else:
                receipt["disposition"] = "failed_after_effects" if effects["applied"] + effects["unknown"] else "failed_no_effects"
        wall = round((time.monotonic() - self._started) * 1000) if status == "running" else self._wall_ms
        receipt.update(
            programDigest=sha256(self._params["program"]),
            limits=self._amounts(limit["wallTimeMs"], limit["toolCalls"], limit["outputBytes"], limit["memoryBytes"], self._admitted.cost_limit),
            usage=self._amounts(wall, self._dispatched, self._output_bytes, self._memory_peak, self._spent),
            effects=effects,
            trace=trace,
        )
        if trace != "none":
            receipt["calls"] = [dict(c) for c in self._calls]
        result: dict[str, Any] = {"executionId": self._params["executionId"], "status": status}
        if status == "completed":
            result["output"] = self._output
        if self._error:
            result["error"] = self._error
        result["receipt"] = receipt
        return result

    # ---- how it ends ----

    def _end(self, status: str, error: dict[str, Any] | None = None) -> None:
        if self._ended is None:
            self._ended = (status, error)

    def _exhausted(self, dimension: str) -> None:
        self._end("budget_exhausted", {"reason": "budget_exhausted", "message": f"The {dimension} budget ran out.", "dimension": dimension})

    def _fail(self, reason: str, message: str) -> None:
        if _OOM.search(message):
            self._exhausted("memoryBytes")
        else:
            self._end("failed", {"reason": reason, "message": message})

    def _note_memory(self, used: Any) -> None:
        if not isinstance(used, int):
            return
        self._memory_peak = max(self._memory_peak, used)
        if self._ended is None and used > self._admitted.limit["memoryBytes"]:
            self._exhausted("memoryBytes")

    # ---- the program's questions ----

    async def _send(self, message: dict[str, Any]) -> None:
        try:
            async with self._lock:
                await self._stdin.send(json.dumps(message).encode() + b"\n")
        except (anyio.BrokenResourceError, anyio.ClosedResourceError):
            pass  # the program has answered and gone; nobody is left to tell

    def _remaining(self) -> dict[str, Any]:
        limit = self._admitted.limit
        left: dict[str, Any] = {
            "wallTimeMs": max(0, round((self._deadline - time.monotonic()) * 1000)),
            "toolCalls": limit["toolCalls"] - self._dispatched,
            "outputBytes": limit["outputBytes"],
        }
        if self._cost:
            left["cost"] = self._money(self._admitted.cost_limit - self._spent)
        return left

    def _host_call(self, name: Any, raw: Any, tg: Any) -> dict[str, Any] | None:
        """`tools.call` from the program: refused with a reason, stopped by the budget (None), or dispatched and recorded."""
        admitted = self._admitted

        def refuse(code: str, message: str) -> dict[str, Any]:
            return {"t": "reply", "refuse": {"code": code, "message": message}}

        try:
            args = json.loads(raw)
            if not isinstance(args, dict) or not isinstance(name, str):
                raise ValueError
        except (TypeError, ValueError):
            return refuse("protocol_error", "Tool arguments must be a JSON object.")

        record: dict[str, Any] = {"seq": len(self._calls) + 1, "tool": name}
        tool = admitted.tools.get(name)
        constraint = self._params["grant"]["tools"].get(name)

        def fill(outcome: str, applied: str | None, price: int = 0) -> None:
            # In the draft's order: seq, tool, effect, outcome, applied, digest, arguments, cost.
            if tool:
                record["effect"] = tool.effect
            record["outcome"] = outcome
            if tool and tool.effect != "read" and applied:
                record["applied"] = applied
            if admitted.trace != "none":
                record["argumentsDigest"] = sha256(canonical_json(args))
            if admitted.trace == "full":
                record["arguments"] = args
            if price or (self._cost and tool and tool.price and outcome != "denied"):
                record["cost"] = self._money(price)
            self._calls.append(record)

        def deny(code: str, message: str) -> dict[str, Any]:
            fill("denied", "no")
            return refuse(code, message)

        if tool is None or constraint is None:
            return deny("permission_denied", f'The grant does not name "{name}".')
        used = self._per_tool.get(name, 0)
        max_calls = constraint.get("maxCalls")
        if max_calls is not None and used >= max_calls:
            return deny("permission_denied", f'"{name}" may be called {max_calls} time(s) in this execution.')
        if tool.requires_approval and not constraint.get("approved"):
            return deny("approval_required", f'"{name}" needs approval the grant does not carry.')

        # Checked before dispatch, so never overshot.
        if self._dispatched + 1 > admitted.limit["toolCalls"]:
            return self._exhausted("toolCalls")
        price = micros(tool.price) if tool.price else 0
        if self._cost and self._spent + price > admitted.cost_limit:
            return self._exhausted("cost")

        self._dispatched += 1
        self._spent += price
        self._per_tool[name] = used + 1
        fill("unknown", "unknown", price)
        self._last_dispatched = record["seq"]
        self._inflight.add(record["seq"])
        tg.start_soon(self._dispatch, record, tool, args)
        return {"t": "reply", "id": record["seq"]}

    async def _dispatch(self, record: dict[str, Any], tool: HostTool, args: dict[str, Any]) -> None:
        t0 = time.monotonic()
        try:
            r = await tool.call(args)
            is_error = bool(r.get("isError"))
            ok: dict[str, Any] = {"content": r.get("content") or []}
            if r.get("structuredContent") is not None:
                ok["structuredContent"] = r["structuredContent"]
            ok["isError"] = is_error
            outcome, text = ("tool_error" if is_error else "ok"), es_json({"ok": ok})
        except Exception as e:  # a failure of the call itself, told to the program as one
            outcome, text = "protocol_error", es_json({"err": {"code": "protocol_error", "message": str(e)}})
        # After the end the server no longer observes outcomes: the record stays unknown.
        if self._ended is not None:
            return
        self._inflight.discard(record["seq"])
        record["outcome"] = outcome
        record["durationMs"] = round((time.monotonic() - t0) * 1000)
        if outcome != "protocol_error":
            record["resultBytes"] = len(utf8(text))
        if tool.effect != "read":
            record["applied"] = "yes" if outcome == "ok" else "no" if tool.atomic else "unknown"
        await self._send({"t": "settle", "id": record["seq"], "json": text})

    # ---- running it ----

    async def _converse(self, reader: BufferedByteReceiveStream, tg: Any, max_line: int) -> str | None:
        """Answers the program until it answers back. None: the execution ended some other way."""
        while self._ended is None:
            try:
                message = json.loads(await reader.receive_until(b"\n", max_line))
            except (anyio.EndOfStream, anyio.IncompleteRead, anyio.ClosedResourceError, anyio.BrokenResourceError):
                return self._fail("internal", "The sandbox ended without a result.")
            except (anyio.DelimiterNotFound, ValueError):
                return self._fail("internal", "The sandbox said something that could not be read.")
            self._note_memory(message.get("mem"))
            if self._ended is not None:
                return None
            kind = message.get("t")
            if kind == "call":
                reply = self._host_call(message.get("name"), message.get("args"), tg)
                if reply is None:
                    return None
                await self._send(reply)
            elif kind == "remaining":
                await self._send({"t": "reply", "left": self._remaining()})
            elif kind == "done":
                return message.get("text") if isinstance(message.get("text"), str) else "{}"
            elif kind == "fail":
                return self._fail(str(message.get("reason")), str(message.get("message")))
        return None

    def _answered(self, text: str) -> bool:
        """The program answered: an error of its own, or an output to take once its calls are in."""
        try:
            done = json.loads(text)
            if not isinstance(done, dict):
                raise ValueError
        except ValueError:
            self._fail("program_error", "The program's answer could not be read.")
            return False
        err = done.get("err")
        if isinstance(err, dict):
            code = err.get("code")
            self._fail(code if code in ("permission_denied", "approval_required") else "program_error", str(err.get("message")))
            return False
        self._output = done.get("ok")
        return True

    async def _drive(self) -> None:
        hard = self._admitted.limit["memoryBytes"]
        # QuickJS reports its own limit as an exception a program can catch, which a budget must not allow.
        # So the hard limit sits above the budget, and the budget is enforced from this side.
        hard += (hard >> 2) + (1 << 20)
        start: dict[str, Any] = {"program": self._params["program"], "hardMemory": hard}
        if "input" in self._params:
            start["input"] = es_json(self._params["input"])
        async with await anyio.open_process([sys.executable, "-I", SANDBOX], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env={}) as process:
            try:
                self._stdin = process.stdin
                await self._send(start)
                text: str | None = None
                async with anyio.create_task_group() as tg:
                    text = await self._converse(BufferedByteReceiveStream(process.stdout), tg, 8 * hard)  # type: ignore[arg-type]
                    if text is None or not self._answered(text):
                        text = None
                        tg.cancel_scope.cancel()
                    # Otherwise the group waits here: calls the program started and did not await still have outcomes to record.
                if text is not None and self._ended is None:
                    size = len(utf8(text[6:-1])) if text.startswith('{"ok":') else 4
                    if size > self._admitted.limit["outputBytes"]:
                        self._output = None
                        self._exhausted("outputBytes")
                    else:
                        self._output_bytes = size
                        self._end("completed")
            finally:
                try:
                    process.kill()
                except ProcessLookupError:
                    pass

    async def run(self) -> dict[str, Any]:
        """Runs the program to its end, whichever end that is, and answers the finished execution."""
        try:
            with anyio.move_on_after(max(0.0, self._deadline - time.monotonic())) as scope:
                await self._drive()
            if scope.cancelled_caught:
                self._exhausted("wallTimeMs")
            if self._ended is None:
                self._end("failed", {"reason": "internal", "message": "The execution ended without a result."})
        except anyio.get_cancelled_exc_class():
            self._end("cancelled")
            raise
        except Exception as e:  # a failure in here is how the execution ended, and its receipt says so
            self._fail("internal", str(e) or type(e).__name__)
        finally:
            status, error = self._ended or ("failed", {"reason": "internal", "message": "The execution ended without a result."})
            self._wall_ms = round((time.monotonic() - self._started) * 1000)
            if error and self._last_dispatched is not None:
                error = {**error, "seq": self._last_dispatched}
            self._status, self._error = status, error
        return self.snapshot()
