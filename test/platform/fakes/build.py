"""Test double for sopdemo/plantpool/build.py: reads $PLANTPOOL_ROWS, writes <out>/rows.json, counts builds in
$FAKE_OUT/builds, prints {"kept": n} (documents with more than one section)."""
import json, os, sys
rows = json.load(open(os.environ["PLANTPOOL_ROWS"])); out = sys.argv[1]; os.makedirs(out, exist_ok=True)
json.dump(rows, open(os.path.join(out, "rows.json"), "w"))
f = os.path.join(os.environ["FAKE_OUT"], "builds"); n = int(open(f).read()) if os.path.exists(f) else 0; open(f, "w").write(str(n + 1))
docs = {}
for r in rows: docs.setdefault(r["number"], []).append(r)
print(json.dumps({"kept": sum(1 for d in docs.values() if len(d) > 1), "stubs": 0, "stub_numbers": []}))
