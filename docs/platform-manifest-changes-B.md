# Platform manifest changes for part B (D59, D61)

CLEAR's platform manifest (`apps/audit/manifest.json` in the platform release repository) needs these additions for the
External audit, Vendor audit and Gap assessment sections. Nothing is removed. Merge them into the manifest of the release
that ships this branch.

```json
{
  "permissions": [
    { "code": "audit.external.manage", "label": "External audits: record audits and observations, prepare the compliance report, send CAPAs to QMS" },
    { "code": "audit.vendor.manage", "label": "Vendor audits: keep the supplier list, plan and record supplier audits, review supplier responses" },
    { "code": "audit.gaps.view", "label": "Gap assessment: see the summary of gaps from internal and external audits" }
  ],
  "reads": {
    "master_data": ["supplier_v1"],
    "qms": ["capa_extension_v1", "supplier_approval_v1"]
  }
}
```

Notes
- Each new read is switched on by the site's config links (`customers/<site>.yaml`, `links: audit:`): master_data
  `supplier_v1`; qms `capa_extension_v1`, `supplier_approval_v1`. The manifest only allows them.
- `publishes` stays `["capa_request_v1"]`: the view keeps its columns and gains the last column `source_kind`
  (`internal` / `external`); external rows carry references `CLEAR-9<6+ digits>-<n>`, which the QMS reader (QMS D-34)
  already files. QMS needs no change; it may later use `source_kind` to set the source "Regulatory inspection".
- `qms capa_v1` is already read; part B also reads its columns `owner_name`, `due_date`, `closed_at`, `capa_due_date`,
  `plan_owner_name` (QMS 0013 / 0015).
- Without the new reads the sections still work: suppliers are typed, the qualification status is kept in CLEAR, and no
  due-date extensions are shown.
- The HoD (`audit.template.setup`) already has both manage rights; approvers (`audit.audit.close`) sign compliance
  reports; viewers (`audit.view`) read the three sections.
