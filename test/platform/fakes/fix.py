"""Test double for fixadvice/live/api.py (no model call)."""
import json, sys
q = json.load(sys.stdin)
print(json.dumps({"status": "answered", "sections": {"now": ["Quarantine."], "fix": ["Write the SOP."]}, "plant": q.get("plant", ""), "meta": {"cost_usd": 0.03, "seconds": 0.1, "model": "fake"}}))
