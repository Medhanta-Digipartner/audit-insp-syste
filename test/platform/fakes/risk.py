"""Test double for fixadvice/risk/live/api.py (same stdin / stdout JSON; no model call, no spend). Observation words steer it:
GARBAGE -> not JSON; BADLEVEL -> a level that is not High/Medium/Low; SLOW -> waits 3 s; else a fixed 2-risk answer."""
import json, sys, time
q = json.load(sys.stdin); o = q.get("observation", "")
if "SLOW" in o: time.sleep(3)
if "GARBAGE" in o: print("oops"); sys.exit(0)
lv = "Severe" if "BADLEVEL" in o else "High"
assert q["question"] and q["status"] in ("Not", "Partially", "Conditionally"), q
assert q["names"] and all(isinstance(c, dict) and c["text"] for c in q["clauses"]), q
R = "because a patient could get a mixed-up product (serious and possible)"
print(json.dumps({"status": "answered", "overall": {"level": lv, "reason": R}, "do_now": ["Quarantine the loose labels."],
  "risks": [{"level": lv, "reason": R, "risk": "Loose labels could go on the wrong batch.", "why": "Wrong label = wrong identity. Labels were loose. No reconciliation.",
             "actions": ["Lock all labels in one store.", "Reconcile labels per batch."]},
            {"level": "Medium", "reason": "because records could be incomplete (moderate and possible)", "risk": "Records may not show who issued labels.", "why": "x", "actions": ["Add an issue log."]}],
  "footer": "Suggestion - check with your QA.", "text": "...", "meta": {"cost_usd": 0.01, "seconds": 0.1, "model": "fake"}}))
