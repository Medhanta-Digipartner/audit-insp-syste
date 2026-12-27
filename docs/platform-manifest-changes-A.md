# Platform manifest changes for CLEAR part A (D58 schedule, D60 auditor qualification)

The release lead applies these to the platform's `apps/audit/manifest.json` (this repository cannot change it).

1. New read: TIDE's training records (auditor qualification). With the read in the manifest AND the link in the
   site's config (`customers/<site>.yaml`, `links: audit: recruitment: [training_v1]`), the platform's apply sets
   `RECRUITMENT_DATABASE_URL` for CLEAR and switches the link on (`platform.set_link('audit_app', array['training_v1'], ...)`
   in the recruitment database). Without it CLEAR works standalone: test results are recorded in CLEAR.

```json
"reads": {
  "identity": ["employee_v1", "permission_grant_v1"],
  "master_data": ["room_v1", "equipment_v1", "product_v1"],
  "qms": ["document_text_v1", "capa_v1"],
  "recruitment": ["training_v1"]
}
```

2. No new permission. The schedule and auditor qualification are changed by the HoD (`audit.template.setup`) and seen
   by every CLEAR role. Suggested new label for the existing code:

```json
{ "code": "audit.template.setup", "label": "HoD: make template shells and pick their lead auditor, re-open audits, plan the internal audit schedule, keep auditor qualification" }
```

3. Migration `db/migrations/0008_schedule_quals.sql` (additive: `schedule_entries`, `qual_items`, `qual_settings`,
   `qual_records`; column-level UPDATE grants to `audit_app`). Nothing published.

4. `source.commit`: the merge commit of branch `clear-mod-a`.
