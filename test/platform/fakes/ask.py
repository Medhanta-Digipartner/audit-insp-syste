"""Test double for rag/api.py (no model call)."""
import json, sys
q = json.load(sys.stdin)
print(json.dumps({"v": 1, "status": "answered", "answer": "Water for injection: see the clauses.", "points": [{"ref": "x"}], "question": q["question"], "meta": {"cost_usd": 0.01, "seconds": 0.1, "model": "fake"}}))
