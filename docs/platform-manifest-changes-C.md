# Platform changes for the audit report views (D63)

CLEAR publishes three more report views (migration 0010): `audit_v1`, `audit_finding_v1`, `audit_plan_v1`. ASSURE (QMS)
reads them for the APQR / PQR and its planning. Nothing is removed. Merge these into the platform release that pins
this branch's commit.

## (a) `apps/audit/manifest.json`

```json
  "publishes": [
    "capa_request_v1",
    "audit_v1",
    "audit_finding_v1",
    "audit_plan_v1"
  ],
```

## (b) `apps/qms/manifest.json`, `reads`

```json
    "audit": [
      "capa_request_v1",
      "audit_v1",
      "audit_finding_v1",
      "audit_plan_v1"
    ]
```

`capa_request_v1` is already in the QMS manifest and in the sites' links. Keep it, and add the three new views.

## (c) Site config, `links: qms: audit:` (each site that licenses both, e.g. `customers/<site>.yaml`)

```yaml
    audit:
      - capa_request_v1
      - audit_v1
      - audit_finding_v1
      - audit_plan_v1
```

## (d) `test/apply.test.ts`

- In the QMS block: `expect(manifest('qms').reads).toEqual({ ... audit: ['capa_request_v1', 'audit_v1', 'audit_finding_v1', 'audit_plan_v1'] })`
- In the CLEAR block: `expect(manifest('audit').publishes).toEqual(['capa_request_v1', 'audit_v1', 'audit_finding_v1', 'audit_plan_v1']);`

## Notes
- QMS also publishes a view named `audit_v1` (its own audits, for the automated auditor). The two views are different:
  they live in different databases, and a link always names its provider (`qms: audit_v1` and `audit: audit_v1`).
- The views need no grant in the migration: the link switch (`platform.set_link`) gives the reader SELECT while the
  link is on.
- The QMS side that shows these rows (APQR section, planning) is QMS work. Until it ships, the link gives read access
  and nothing uses it.
