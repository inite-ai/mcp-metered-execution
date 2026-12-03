"""The program's side: one process per execution, started by `execution.py`.

It holds the interpreter and nothing else. No tool, no credential and no
budget lives here: every `tools.call` is a question to the parent process over
stdin and stdout, and the parent ends this process when the execution is over.
Run as a script with `python -I` and an empty environment.
"""

import json
import os
import sys

import quickjs

BOOT = r"""
(function () {
  const host = globalThis.__host, remaining = globalThis.__remaining
  delete globalThis.__host
  delete globalThis.__remaining
  const waiting = new Map()
  let answer = null
  const tools = Object.freeze({
    call: async (name, args) => {
      const r = host(String(name), JSON.stringify(args === undefined ? {} : args))
      const o = JSON.parse(typeof r === 'string' ? r : await new Promise((resolve) => waiting.set(r, resolve)))
      if (o.err) { const e = new Error(o.err.message); e.code = o.err.code; throw e }
      return o.ok
    },
  })
  const budget = Object.freeze({ remaining: () => JSON.parse(remaining()) })
  const run = async (main, inputJson) => {
    try {
      const out = await main({ tools, budget, input: inputJson === undefined ? undefined : JSON.parse(inputJson) })
      return JSON.stringify({ ok: out === undefined ? null : out })
    } catch (e) {
      // What the program threw is its answer, carried out of the sandbox as data.
      return JSON.stringify({ err: { message: e instanceof Error ? e.name + ': ' + e.message : String(e), code: e && e.code } })
    }
  }
  return {
    run: (main, inputJson) => {
      run(main, inputJson).then(
        (text) => { answer = text },
        () => { answer = '{"err":{"message":"The program failed in a way that could not be described."}}' },
      )
    },
    settle: (id, json) => { const f = waiting.get(id); waiting.delete(id); if (f) f(json) },
    answer: () => answer,
  }
})()
"""

# The interpreter this binding carries is ES2021. These are the library functions ES2022 and ES2023 added.
LIBRARY = r"""
(function () {
  const def = (o, k, f) => { if (!(k in o)) Object.defineProperty(o, k, { value: f, writable: true, configurable: true }) }
  const at = function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return i < 0 || i >= this.length ? undefined : this[i] }
  def(Array.prototype, 'at', at)
  def(String.prototype, 'at', at)
  def(Object, 'hasOwn', (o, k) => Object.prototype.hasOwnProperty.call(Object(o), k))
  def(Array.prototype, 'findLastIndex', function (f, t) { for (let i = this.length - 1; i >= 0; i--) if (f.call(t, this[i], i, this)) return i; return -1 })
  def(Array.prototype, 'findLast', function (f, t) { const i = this.findLastIndex(f, t); return i < 0 ? undefined : this[i] })
  def(Array.prototype, 'toSorted', function (c) { return Array.from(this).sort(c) })
  def(Array.prototype, 'toReversed', function () { return Array.from(this).reverse() })
  def(Array.prototype, 'toSpliced', function (...a) { const c = Array.from(this); c.splice(...a); return c })
  def(Array.prototype, 'with', function (i, v) {
    const c = Array.from(this), n = Math.trunc(i) || 0, k = n < 0 ? n + c.length : n
    if (k < 0 || k >= c.length) throw new RangeError('Invalid index')
    c[k] = v
    return c
  })
})()
"""

# A module can import itself: this is how its default export is reached without a loader.
ENTRY = "\n;import __entry from '<input>';globalThis.__main = __entry\n"


def main() -> None:
    out, inp = sys.stdout.buffer, sys.stdin.buffer
    early: list[dict] = []  # results that arrived while a question was open

    def send(message: dict) -> None:
        out.write(json.dumps(message).encode() + b"\n")
        out.flush()

    def read() -> dict:
        line = inp.readline()
        if not line:
            os._exit(0)  # the parent is gone or done with us
        return json.loads(line)

    def ask(message: dict) -> dict:
        send(message)
        while True:
            reply = read()
            if reply["t"] == "reply":
                return reply
            early.append(reply)

    start = read()
    ctx = quickjs.Context()
    ctx.set_memory_limit(start["hardMemory"])
    ctx.set_max_stack_size(512 * 1024)

    def mem() -> int:
        return ctx.memory()["memory_used_size"]

    def host(name, args):
        reply = ask({"t": "call", "name": name, "args": args, "mem": mem()})
        if "refuse" in reply:
            return json.dumps({"err": reply["refuse"]})
        return reply["id"]

    def remaining():
        return json.dumps(ask({"t": "remaining", "mem": mem()})["left"])

    def describe(e: Exception) -> str:
        return str(e).strip().split("\n", 1)[0]

    ctx.add_callable("__host", host)
    ctx.add_callable("__remaining", remaining)
    ctx.eval(LIBRARY)
    ctx.eval("globalThis.__boot = " + BOOT)
    run, settle, answer = ctx.eval("__boot.run"), ctx.eval("__boot.settle"), ctx.eval("__boot.answer")
    ctx.eval("delete globalThis.__boot")
    try:
        ctx.module(start["program"] + ENTRY)
    except quickjs.JSException as e:
        return send({"t": "fail", "reason": "compile_error", "message": describe(e), "mem": mem()})
    if ctx.eval("typeof globalThis.__main") != "function":
        return send({"t": "fail", "reason": "compile_error", "message": "The program must default-export a function.", "mem": mem()})

    entry = ctx.get("__main")
    try:
        if "input" in start:
            run(entry, start["input"])
        else:
            run(entry)
    except quickjs.JSException as e:
        return send({"t": "fail", "reason": "program_error", "message": describe(e), "mem": mem()})

    while True:
        try:
            while ctx.execute_pending_job():
                pass
        except quickjs.JSException as e:
            return send({"t": "fail", "reason": "program_error", "message": describe(e), "mem": mem()})
        text = answer()
        if text is not None:
            return send({"t": "done", "text": text, "mem": mem()})
        message = early.pop(0) if early else read()
        if message["t"] == "settle":
            settle(message["id"], message["json"])


if __name__ == "__main__":
    main()
