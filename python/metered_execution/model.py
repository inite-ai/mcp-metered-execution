"""What metered execution is made of: the words of the receipt, the settings a
server publishes, and the small things everything else counts with.

Follows seps/0000-metered-execution.md, revision 0.1.0. Values that cross the
wire are plain dicts with the draft's own key names.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

EXTENSION_ID = "ai.inite/metered-execution"

EFFECTS = ("read", "write", "destructive")
TRACES = ("none", "digest", "full")
NUMERIC = ("wallTimeMs", "toolCalls", "outputBytes", "memoryBytes")
DIMENSIONS = (*NUMERIC, "cost")

ToolResult = dict[str, Any]
"""`content`, `structuredContent`, `isError`: what a tool hands back."""


@dataclass
class HostTool:
    """A tool as the executor sees it."""

    effect: str
    call: Callable[[dict[str, Any]], Awaitable[ToolResult]]
    requires_approval: bool = False
    """The server's policy asks for a user's approval before this tool runs."""
    price: str | None = None
    """The most one call can cost, a decimal in the executor's currency."""
    atomic: bool = False
    """An error from this tool means nothing was applied."""


@dataclass
class Settings:
    """What a server meters and offers. `dimensions` is published as it is."""

    dimensions: dict[str, dict[str, Any]]
    effects: list[str] = field(default_factory=lambda: ["read"])
    receipt_ttl_ms: int = 600_000
    max_program_bytes: int = 65_536

    def capability(self) -> dict[str, Any]:
        """The settings object a server advertises under the extension identifier."""
        return {
            "runtimes": ["javascript"],
            "dimensions": self.dimensions,
            "effects": self.effects,
            "trace": list(TRACES),
            "receiptTtlMs": self.receipt_ttl_ms,
            "maxProgramBytes": self.max_program_bytes,
        }


class ExecutionRejected(Exception):
    """Nothing ran. Becomes a JSON-RPC error with `data.reason`."""

    def __init__(self, reason: str, message: str, data: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message
        self.data = data or {}


@dataclass
class Admitted:
    """What the check before anything runs leaves for the execution."""

    tools: dict[str, HostTool]
    limit: dict[str, int]
    cost_limit: int
    trace: str


def utf8(s: str) -> bytes:
    """UTF-8 as a JavaScript engine writes it: a lone surrogate becomes U+FFFD."""
    return s.encode("utf-16", "surrogatepass").decode("utf-16", "replace").encode("utf-8")


def sha256(s: str) -> str:
    return "sha256:" + hashlib.sha256(utf8(s)).hexdigest()


_LONE = re.compile("[\ud800-\udfff]")


def _es_string(s: str) -> str:
    return _LONE.sub(lambda m: "\\u%04x" % ord(m.group()), json.dumps(s, ensure_ascii=False))


def _es_number(x: float) -> str:
    """Number::toString of ECMAScript, which RFC 8785 serializes numbers with."""
    if x != x or x in (float("inf"), float("-inf")):
        return "null"
    if x == 0:
        return "0"
    sign, digits, exp = Decimal(repr(x)).as_tuple()
    text = "".join(map(str, digits)).rstrip("0")
    n = len(digits) + int(exp)  # where the decimal point falls
    k = len(text)
    if k <= n <= 21:
        body = text + "0" * (n - k)
    elif 0 < n <= 21:
        body = text[:n] + "." + text[n:]
    elif -6 < n <= 0:
        body = "0." + "0" * -n + text
    else:
        e = n - 1
        body = text[0] + ("." + text[1:] if k > 1 else "") + "e" + ("+" if e >= 0 else "-") + str(abs(e))
    return ("-" if sign else "") + body


def es_json(v: Any, *, canonical: bool = False) -> str:
    """JSON as `JSON.stringify` writes it; with `canonical`, RFC 8785 (keys sorted by UTF-16 code unit)."""
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, str):
        return _es_string(v)
    if isinstance(v, int):
        return str(v) if abs(v) < 10**21 else _es_number(float(v))
    if isinstance(v, float):
        return _es_number(v)
    if isinstance(v, (list, tuple)):
        return "[" + ",".join(es_json(x, canonical=canonical) for x in v) + "]"
    keys = list(v)
    if canonical:
        keys.sort(key=lambda k: k.encode("utf-16-be", "surrogatepass"))
    return "{" + ",".join(_es_string(k) + ":" + es_json(v[k], canonical=canonical) for k in keys) + "}"


def canonical_json(v: Any) -> str:
    return es_json(v, canonical=True)


# Money is counted in millionths, as integers: sums of decimals do not drift.
_MICRO = 1_000_000
_AMOUNT = re.compile(r"\d+(?:\.\d{1,6})?", re.ASCII)


def micros(amount: Any) -> int:
    if not isinstance(amount, str) or not _AMOUNT.fullmatch(amount):
        raise ExecutionRejected("unsupported_dimension", f'"{amount}" is not a decimal amount with at most six places.')
    whole, _, frac = amount.partition(".")
    return int(whole) * _MICRO + int(frac.ljust(6, "0"))


def decimal(u: int) -> str:
    frac = str(u % _MICRO).rjust(6, "0").rstrip("0")
    return str(u // _MICRO) + ("." + frac if frac else "")
