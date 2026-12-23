"""Adapter from the FSIG #20 draft client-safety contract to the demo host.

Each adapter instance starts one `node bridge.mjs` process, which holds one
isolated demo rig (local Billing seller, test wallet signer, local settlement
ledger, a private journal directory). This module only forwards calls and
converts replies. It contains no claim, authorization or payment logic.
"""
import json
import os
from pathlib import Path
import subprocess
import weakref

from conformance.contract import AccessDenied, Observation

HERE = Path(__file__).resolve().parent
NODE = os.environ.get("NODE", "node")
# Optional: append one JSON line per denied operation and per race to this file.
DENIALS = os.environ.get("DEMO_EVIDENCE")


def _stop(process):
    if process.poll() is None:
        try:
            process.stdin.write('{"command":"shutdown"}\n')
            process.stdin.flush()
            process.wait(timeout=10)
        except Exception:
            process.kill()
            process.wait(timeout=10)


class DemoAdapter:
    def __init__(self, broken=False):
        self.broken = broken
        self.process = None

    def _call(self, command, **args):
        self.process.stdin.write(json.dumps({"command": command, **args}) + "\n")
        self.process.stdin.flush()
        while True:
            line = self.process.stdout.readline()
            if not line:
                raise RuntimeError("demo bridge exited")
            if line.startswith("@@"):
                break
        reply = json.loads(line[2:])
        if "error" in reply:
            # Not a denial. The runner scores this as unproven.
            raise RuntimeError(reply["error"])
        return reply["ok"]

    def _guarded(self, command, actor):
        reply = self._call(command, actor=actor)
        if reply.get("denied"):
            if DENIALS:
                row = {"case": self.case, "operation": command, "actor": actor,
                       "reason": reply["reason"], "hostLookups": reply["hostLookups"],
                       "returnedFields": sorted(k for k in reply if k not in
                                                ("denied", "reason", "hostLookups"))}
                if command == "recover":
                    row["sellerOtherBuyer"] = self._call("sellerProbe")
                with open(DENIALS, "a") as out:
                    out.write(json.dumps(row, sort_keys=True) + "\n")
            raise AccessDenied(reply["reason"])
        return reply

    def initialize(self, root, *, cap):
        root = Path(root)
        root.mkdir(parents=True, exist_ok=True)
        self.case = root.name
        env = dict(os.environ, TMPDIR=str(root), npm_config_offline="true")
        self.process = subprocess.Popen(
            [NODE, str(HERE / "bridge.mjs")], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            text=True, env=env, cwd=str(root))
        weakref.finalize(self, _stop, self.process)
        self._call("init", cap=cap, broken=self.broken)

    def claim(self, actor):
        reply = self._guarded("claim", actor)
        return reply["key"], reply["fresh"]

    def execute(self, actor):
        return self._guarded("execute", actor)["result"]

    def recover(self, actor):
        return self._guarded("recover", actor)["result"]

    def grant_continuation(self, actor):
        self._call("grant", actor=actor)

    def race(self, workers):
        self.workers = self._call("race", workers=workers)
        if DENIALS:
            with open(DENIALS, "a") as out:
                out.write(json.dumps({"case": self.case, "operation": "race", **self.workers},
                                     sort_keys=True) + "\n")

    def observe(self):
        s = self._call("observe")
        return Observation(tuple(s["operation_keys"]), s["signature_count"], s["tool_call_count"],
                           s["transfer_count"], s["spent"], s["reserved"])


def make_adapter():
    return DemoAdapter()


def make_broken_adapter():
    """Negative control: workers are the demo's cases/stale-worker.mjs."""
    return DemoAdapter(broken=True)
