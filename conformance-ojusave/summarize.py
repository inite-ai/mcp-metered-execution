"""Aggregate a runner report and the adapter's evidence lines. No identifiers.

    python3 -I summarize.py demo-results.json demo-evidence.jsonl
"""
from collections import Counter
import json
import sys

report = json.load(open(sys.argv[1]))
lines = [json.loads(line) for line in open(sys.argv[2])] if len(sys.argv) > 2 else []
out = {"contract": report["contract"], "adapter": report.get("adapter"),
       "status": dict(Counter(r["status"] for r in report["results"])), "atomic": {}, "denied": {}}
for workers in ("2", "8"):
    rows = [r for r in report["results"] if r["case"].startswith(f"ATOMIC-{workers}-")]
    after = [r["evidence"].get("after", {}) for r in rows]
    races = [l for l in lines if l["operation"] == "race" and l["case"].startswith(f"ATOMIC-{workers}-")]
    out["atomic"][workers] = {
        "races": len(rows),
        "status": dict(Counter(r["status"] for r in rows)),
        "operationKeysPerRace": dict(Counter(len(a.get("operation_keys", [])) for a in after)),
        "signerCallsPerRace": dict(Counter(a.get("signature_count") for a in after)),
        "toolCallsPerRace": dict(Counter(a.get("tool_call_count") for a in after)),
        "transfersPerRace": dict(Counter(a.get("transfer_count") for a in after)),
        "spentReservedAfter": dict(Counter(f'{a.get("spent")}/{a.get("reserved")}' for a in after)),
        "workersReadyBeforeStart": dict(Counter(l["ready"] for l in races)),
        "distinctWorkerProcesses": dict(Counter(l["processes"] for l in races)),
        "workersAskedToSign": dict(Counter(l["askedToSign"] for l in races)),
    }
for case in ("AUTH-pending", "AUTH-settled"):
    row = next(r for r in report["results"] if r["case"] == case)
    out["denied"][case] = {
        "status": row["status"],
        "operations": {
            l["operation"]: {"hostLookups": l["hostLookups"], "returnedFields": l["returnedFields"],
                             "reason": l["reason"]}
            for l in lines if l["case"] == case and l["operation"] != "race"},
        "sellerOtherBuyer": next((l["sellerOtherBuyer"] for l in lines
                                  if l["case"] == case and "sellerOtherBuyer" in l), None),
    }
print(json.dumps(out, indent=2, sort_keys=True))
