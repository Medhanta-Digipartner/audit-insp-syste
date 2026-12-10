"""Test double for autoaudit/live/run.py (same stdin / stdout JSON, AA_PROGRESS lines on stderr; no database, no model
call, no spend). It proves which installation it was started for: it loads AA_CONNECTIONS, each database's env file and
that file's PGPASSWORD_FILE (as run.py does) and writes to $FAKE_OUT/auto-last.json the connections file, the databases
and whether the password file could be read (never the password). Mode from $FAKE_OUT/auto-mode:
ok (default) | slow (0.3 s per point; SIGTERM -> the points done so far, marked incomplete) | fail (status unavailable)
| garbage (not JSON) | nocard (only the first point has a card: the others get nothing back). Statuses by point order: not_compliant, partial, compliant, needs_person, cannot_check, repeated;
the same point gives the same finding in every run (a second run reuses the risk suggestion). One extra point that is not in the
request is always added (the app must drop it)."""
import json, os, signal, sys, time
q = json.load(sys.stdin)
out = os.environ.get("FAKE_OUT", "/tmp")
try: mode = open(os.path.join(out, "auto-mode")).read().strip()
except OSError: mode = "ok"
conn = os.environ.get("AA_CONNECTIONS", "")
dbs, pw_ok = [], True
for db, envf in json.load(open(conn)).items():
    dbs.append(db)
    e = dict(l.split("=", 1) for l in open(envf).read().split() if "=" in l)
    try: pw_ok = pw_ok and bool(open(e["PGPASSWORD_FILE"]).read().strip())
    except (OSError, KeyError): pw_ok = False
json.dump({"connections": conn, "databases": sorted(dbs), "pw_ok": pw_ok, "points": q["points"], "audit_id": q["audit_id"], "period": [q["period_from"], q["period_to"]],
           "cards": os.environ.get("AA_CARDS", "")}, open(os.path.join(out, "auto-last.json"), "w"))
if mode == "garbage": print("oops"); sys.exit(0)
if mode == "fail": print(json.dumps({"status": "unavailable", "message": "No connection to the plant data yet."})); sys.exit(0)
KINDS = [("not_compliant", "Not compliant", "major"), ("partial", "Partially compliant", "minor"), ("compliant", "Compliant", ""), ("needs_person", "", ""), ("cannot_check", "", "")]
done = []
head = {"card_set": "fakecards001", "rule_version": "rules-test-1"}
def result(incomplete=False):
    r = {"status": "ok", **head, "points": list(done)}
    if incomplete: r["incomplete"] = {"not_run": len(q["points"]) - len(done), "of": len(q["points"])}
    return r
def stop(s, f):
    sys.stdout.write(json.dumps(result(True)) + "\n"); sys.stdout.flush(); os._exit(0)
signal.signal(signal.SIGTERM, stop)
pts = (list(q["points"])[:1] if mode == "nocard" else list(q["points"])) + ["ZZ-NOT-IN-AUDIT"]
for i, p in enumerate(pts):
    st, ans, sev = KINDS[i % 5]
    same = i % 5 == 0
    f = [{"what": "Deviation closed after the due date" if same else f"Finding {i}", "severity": sev or "minor", "records": [f"DEV-{i:03d}", "DEV-999"]}] if ans in ("Not compliant", "Partially compliant") else []
    done.append({"point": p, "status": st, "answer": ans, "grade": sev, "evidence_text": f"Checked records of point {i}.",
                 "observation": f"Two deviations of point {i} were closed after their due date without an extension." if f else "",
                 "decision_says": "No records in the period" if st == "cannot_check" else "",
                 "pack": {"views": ["deviations:deviation_v1", "identity:employee_v1"], "findings": f, "rules": [{"says": "closed on time", "count": len(f), "max_count": 0}],
                          "coverage": {"says": "deviations", "count": 12}, "blocked_by": ["historian: not published"] if st == "needs_person" else []}})
    sys.stderr.write(f"AA_PROGRESS {i + 1} {len(pts)}\n"); sys.stderr.flush()
    if mode == "slow": time.sleep(0.3)
print(json.dumps(result()))
