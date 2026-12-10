"""Test double for sopdemo/live/api.py (no model call): writes what it got (request + SOP_POOL / SOP_POOL_LABEL) to
$FAKE_OUT/sop-in.json and answers GAP, or MISSING when the observation says MISSING."""
import json, os, sys
b = json.load(sys.stdin)
json.dump({"req": b, "pool": os.environ.get("SOP_POOL", ""), "label": os.environ.get("SOP_POOL_LABEL", "")}, open(os.path.join(os.environ["FAKE_OUT"], "sop-in.json"), "w"))
label = os.environ.get("SOP_POOL_LABEL") or "Demo SOPs (fictional company)"
if "MISSING" in b.get("observation", ""):
    print(json.dumps({"status": "answered", "verdict": "MISSING", "governing": [], "missing": [], "label": label, "summary": "No SOP covers it.",
                      "suggested_sop": {"title": "Label control and reconciliation", "contents": [{"line": "Issue labels per batch", "clause_refs": []}]}, "footer": "Suggestion.", "meta": {"cost_usd": 0.02}}))
else:
    print(json.dumps({"status": "answered", "verdict": "GAP", "label": label, "summary": "The SOP lacks a line clearance step.",
                      "governing": [{"sop": "QA-001", "title": "Packing", "section": "5.2", "says": "Clear the line."}],
                      "missing": [{"sop": "QA-001", "title": "Packing", "lacks": "a second check", "clause_refs": []}], "suggested_sop": {}, "footer": "Suggestion.", "meta": {"cost_usd": 0.02}}))
