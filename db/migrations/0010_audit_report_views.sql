-- Owner 2 Jan 2027 (D63): the APQR / PQR in Medhanta ASSURE (QMS) shows the audits done in CLEAR, external audits first.
-- CLEAR publishes three read-only report views beside capa_request_v1: audit_v1 (one row per audit), audit_finding_v1
-- (one row per finding) and audit_plan_v1 (one row per entry of the internal audit schedule, D58). Additive only: no
-- table changes. Same pattern as capa_request_v1 (0007): schema report, security_barrier, read_at + data_as_of on every
-- row, no grant here (a linked reader gets SELECT only while its link is on: platform.set_link). Columns may be added at
-- the end, never renamed or removed (a breaking change is _v2).
--
-- What is published (the same rules as the Gap assessment screen, D59 / D62):
--  - internal audits: only CLOSED ones with the roles flow (results are final at closing; open audits stay need-to-know),
--    never one the HoD left out of the reports (test audits, D62), never a withdrawn one;
--  - external audits: every audit and every observation (the agency's words). The compliance report's answers (root
--    cause, correction, actions, owner, evidence) are NOT published; its target completion date only once the report is
--    approved or submitted (a draft date is not a commitment);
--  - vendor audits: every audit (planned ones too, as plan information); observations only after they were issued to
--    the supplier (a planned audit's observations are drafts); the supplier's target date only once we accepted it.
-- Numbers: audit_id is the number capa_request_v1 uses (internal = the audit's id; external = 9000000 + its id, as in its
-- CAPA references CLEAR-9xxxxxx-n); a vendor audit gets 8000000 + its id (it sends no CAPA). audit_ref = 'CLEAR-' ||
-- audit_id, so a CAPA request's ref starts with its audit's audit_ref.
-- Grade: critical | major | minor | other (CLEAR's own scale; other = other / recommendation). An internal point gets
-- its grade as on the Gap assessment: its critical / major / other grade when the auditor gave one, else Not compliant
-- = major and Partially / Conditionally compliant = minor.

-- The 16 GMP areas of the checklist (public/select.js AREA_NAMES; a test keeps the two the same). Not published.
create view gmp_area_names (code, name) as values
  ('QS', 'Quality system'), ('SUP', 'Suppliers and outsourced activities'), ('DOC', 'Documentation and records'),
  ('REL', 'Batch record review and release'), ('CMP', 'Complaints, quality defects, recalls, returns'),
  ('PER', 'Personnel'), ('PREM', 'Premises'), ('UTIL', 'Utilities'), ('EQ', 'Equipment'), ('WH', 'Warehouse'),
  ('PROD', 'Production (non-sterile)'), ('PACK', 'Packaging and labelling'), ('STER', 'Production (sterile)'),
  ('QC', 'QC laboratory'), ('VAL', 'Qualification and validation'), ('CSV', 'Computerised systems and data integrity');

-- The internal audits that may be published: closed, with the roles flow, not left out of the reports (the latest
-- "left out of reports" / "included in reports again" trail row decides, as leftOutAudits() in src/external.js).
create view published_internal_audits as
select a.* from audits a
where a.status = 'closed' and a.flow is not null
  and coalesce((select t.action from audit_trail t where t.object_type = 'audit' and t.object_id = a.id
    and t.action in ('left out of reports', 'included in reports again') order by t.id desc limit 1), '') <> 'left out of reports';

-- Every finding of the three kinds, with the columns both views need.
create view audit_findings_all as
-- internal: each point of a published audit answered Not / Partially / Conditionally compliant; area, clauses from the
-- CAPA sent to QMS (the point's wording and clauses live in the locked regulation data, not in the database)
select 'internal'::text as kind, a.id as audit_id, v.key as finding_no,
  case when v.value->>'grade' in ('critical', 'major', 'other') then v.value->>'grade'
       when v.value->>'a' = 'Not compliant' then 'major' else 'minor' end as grade,
  v.value->>'a' as finding_type,
  nullif(s.clauses, '') as regulation_ref, g.code as area_code, coalesce(g.name, nullif(s.area, '')) as area_name,
  nullif(coalesce(a.flow->'lines'->v.key->>'dept', a.flow->'areas'->g.code->>'dept', ''), '') as process,
  null::text as supplier_code, null::text as supplier_name, null::uuid as supplier_md_id,
  coalesce(v.value->>'note', '') as text, null::text as status, s.ref as capa_request_ref,
  null::date as response_due, null::date as target_date, null::timestamptz as closed_at, a.updated as data_as_of
from published_internal_audits a
cross join lateral jsonb_each(a.answers) v
left join lateral (select c.ref, c.area, c.clauses from capa_sends c where c.audit_id = a.id and c.line_key = v.key order by c.attempt desc limit 1) s on true
left join gmp_area_names g on g.name = s.area
where jsonb_typeof(v.value) = 'object' and v.value->>'a' in ('Not compliant', 'Partially compliant', 'Conditionally compliant')
union all
-- external: every observation
select 'external', 9000000 + o.audit_id, o.no::text, o.classification, 'observation',
  nullif(o.sop_ref, ''), g.code, g.name, nullif(o.department, ''),
  null, null, null,
  o.text, o.status, s.ref,
  o.response_due, case when e.report->>'status' in ('approved', 'submitted') then o.tcd end, o.closed_at, o.updated_at
from ext_observations o join ext_audits e on e.id = o.audit_id
left join gmp_area_names g on g.code = o.area
left join lateral (select c.ref from ext_capa_sends c where c.obs_id = o.id order by c.attempt desc limit 1) s on true
union all
-- vendor: observations issued to the supplier
select 'vendor', 8000000 + o.audit_id, o.no::text, o.classification, 'observation',
  null, null, null, nullif(o.topic, ''),
  nullif(p.code, ''), p.name, p.md_id,
  o.text, o.status, null,
  o.response_due, case when o.review = 'accepted' then o.supplier_tcd end, o.closed_at, o.updated_at
from vendor_observations o join vendor_audits va on va.id = o.audit_id join suppliers p on p.id = va.supplier_id
where va.status <> 'planned';

-- ---------- report.audit_finding_v1: one row per finding ----------
-- finding_no: the observation's number (external, vendor) or the point's key in CLEAR (internal). finding_type:
-- 'observation' or the internal answer. regulation_ref: external = the SOP / regulation reference typed with the
-- observation; internal = the clauses of the point (from its CAPA). process: external = department; internal = the
-- auditee department of the point; vendor = the checklist topic. status: open | closed (internal points have none:
-- their follow-up is the QMS CAPA, capa_request_ref = report.capa_request_v1.ref). target_date: see the header.
create view report.audit_finding_v1 with (security_barrier) as
select 'CLEAR-' || f.audit_id as audit_ref, f.audit_id, f.kind, f.finding_no, f.grade, f.finding_type, f.regulation_ref,
  f.area_code, f.area_name, f.process, f.supplier_code, f.supplier_name, f.supplier_md_id, f.text, f.status, f.capa_request_ref,
  f.response_due, f.target_date, f.closed_at, now() as read_at, f.data_as_of
from public.audit_findings_all f;
revoke all on report.audit_finding_v1 from public;

-- ---------- report.audit_v1: one row per audit ----------
-- kind: internal | external | vendor. audit_type: internal = 'self-inspection'; external = regulatory | customer |
-- certification; vendor = 'supplier'. agency (external: who audited, e.g. USFDA), body_name (external: the inspecting
-- body / customer name). supplier_*: vendor audits (the supplier's code and master data id when picked from master data).
-- auditors: internal = the lead auditor; vendor = our auditors; external = none (the inspectors are outside people).
-- departments: internal = the auditee departments of the flow; external = the departments audited. areas: internal =
-- the GMP area codes of the audit. scope: vendor only. date_from / date_to: internal = the audit date given (no end
-- date is kept); external = the inspection dates; vendor = planned date and done date (date_from = done date, else
-- the planned date). status: internal closed; external open | closed; vendor planned | issued | closed. outcome:
-- external (e.g. Form 483, VAI) and vendor (acceptable / acceptable with CAPA / not acceptable). *_count: the
-- findings published in audit_finding_v1; reported_counts (external): the counts by class as the agency gave them
-- (may be filled before the observations are typed). report_status / report_submitted_on: the external compliance
-- report's step. closed_at: when the audit was closed.
create view report.audit_v1 with (security_barrier) as
with fc as (
  select audit_id, count(*) filter (where grade = 'critical') as critical_count, count(*) filter (where grade = 'major') as major_count,
    count(*) filter (where grade = 'minor') as minor_count, count(*) filter (where grade = 'other') as other_count,
    count(*) filter (where status = 'open') as open_count, count(*) as finding_count, max(data_as_of) as last_change
  from public.audit_findings_all group by audit_id
), x as (
  select 'internal'::text as kind, a.id as audit_id, 'self-inspection'::text as audit_type, a.name as title,
    null::text as agency, null::text as body_name, null::text as supplier_code, null::text as supplier_name, null::uuid as supplier_md_id,
    nullif(a.flow->'names'->>(a.flow->>'lead'), '') as auditors,
    array(select distinct d from (select v->>'dept' as d from jsonb_each(coalesce(a.flow->'areas', '{}')) e(k, v) where jsonb_typeof(v) = 'object'
      union select v->>'dept' from jsonb_each(coalesce(a.flow->'lines', '{}')) e(k, v) where jsonb_typeof(v) = 'object') q where coalesce(d, '') <> '' order by d) as departments,
    array(select k from jsonb_object_keys(coalesce(a.flow->'areas', '{}')) k order by k) as areas,
    null::text as scope,
    case when a.audit_date ~ '^\d{4}-\d{2}-\d{2}$' then a.audit_date::date end as date_from, null::date as date_to,
    a.status, null::text as outcome, null::jsonb as reported_counts, null::text as report_status, null::date as report_submitted_on,
    null::date as response_due,
    (select max(t.at) from audit_trail t where t.object_type = 'audit' and t.object_id = a.id and t.action = 'audit closed') as closed_at,
    a.updated as changed_at
  from public.published_internal_audits a
  union all
  select 'external', 9000000 + e.id, e.audit_type, e.title, e.agency, nullif(e.body_name, ''), null, null, null,
    null, e.departments, null, null, e.date_from, e.date_to, e.status, nullif(e.outcome, ''), e.counts, e.report->>'status',
    case when e.report->'submitted'->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then (e.report->'submitted'->>'date')::date end,
    e.response_due,
    case when e.status = 'closed' then (select max(t.at) from audit_trail t where t.object_type = 'external' and t.object_id = e.id and t.action = 'external audit closed') end,
    e.updated_at
  from public.ext_audits e
  union all
  select 'vendor', 8000000 + va.id, 'supplier', va.title, null, null, nullif(p.code, ''), p.name, p.md_id,
    nullif((select string_agg(au->>'name', ', ' order by n) from jsonb_array_elements(va.auditors) with ordinality j(au, n) where jsonb_typeof(au) = 'object'), ''),
    null, null, nullif(va.scope, ''), coalesce(va.done_date, va.planned_date), va.done_date, va.status, nullif(va.outcome, ''), null, null, null,
    va.response_due, va.closed_at, va.updated_at
  from public.vendor_audits va join public.suppliers p on p.id = va.supplier_id
)
select 'CLEAR-' || x.audit_id as audit_ref, x.audit_id, x.kind, x.audit_type, x.title, x.agency, x.body_name,
  x.supplier_code, x.supplier_name, x.supplier_md_id, x.auditors, x.departments, x.areas, x.scope, x.date_from, x.date_to,
  x.status, x.outcome,
  coalesce(fc.finding_count, 0) as finding_count, coalesce(fc.critical_count, 0) as critical_count, coalesce(fc.major_count, 0) as major_count,
  coalesce(fc.minor_count, 0) as minor_count, coalesce(fc.other_count, 0) as other_count, coalesce(fc.open_count, 0) as open_count,
  x.reported_counts, x.report_status, x.report_submitted_on, x.response_due, x.closed_at,
  now() as read_at, greatest(x.changed_at, fc.last_change) as data_as_of
from x left join fc on fc.audit_id = x.audit_id;
revoke all on report.audit_v1 from public;

-- ---------- report.audit_plan_v1: one row per entry of the internal audit schedule (D58) ----------
-- The schedule plans a DEPARTMENT (the HoD's department list) on a date with a lead auditor (name as at saving). stage
-- as on the Schedule screen: planned -> template (the HoD made the template) -> in_progress (the audit made from it is
-- started) -> closed, or cancelled (with cancel_reason). overdue: not closed / cancelled and the planned date is before
-- today (plant date, IST). first_planned_date: the date first planned (reschedules keep a reason in the trail; the last
-- one is reschedule_reason). audit_ref: the audit made from the entry (report.audit_v1 holds it once it is closed).
create view report.audit_plan_v1 with (security_barrier) as
select e.id as plan_id, extract(year from e.planned_date)::int as plan_year, e.department, e.planned_date,
  to_char(e.planned_date, 'YYYY-MM') as planned_month,
  coalesce((select case when t.detail->>'planned date' ~ '^\d{4}-\d{2}-\d{2}$' then (t.detail->>'planned date')::date end
    from audit_trail t where t.object_type = 'schedule' and t.object_id = e.id and t.action = 'audit planned' order by t.id limit 1), e.planned_date) as first_planned_date,
  e.lead_name as lead_auditor,
  case when e.cancelled_at is not null then 'cancelled' when a.status = 'closed' then 'closed'
       when a.id is not null and coalesce(a.flow->>'planned', '') <> 'true' then 'in_progress'
       when e.template_id is not null then 'template' else 'planned' end as stage,
  (e.cancelled_at is null and coalesce(a.status, '') <> 'closed' and e.planned_date < (now() at time zone 'Asia/Kolkata')::date) as overdue,
  case when a.id is not null then 'CLEAR-' || a.id end as audit_ref,
  case when a.status = 'closed' then (select max(t.at) from audit_trail t where t.object_type = 'audit' and t.object_id = a.id and t.action = 'audit closed') end as audit_closed_at,
  e.cancelled_at, e.cancel_reason,
  (select t.detail->>'reason' from audit_trail t where t.object_type = 'schedule' and t.object_id = e.id and t.action = 'audit rescheduled' order by t.id desc limit 1) as reschedule_reason,
  now() as read_at, greatest(e.updated_at, a.updated) as data_as_of
from public.schedule_entries e
left join lateral (select x.id, x.status, x.flow, x.updated from public.audits x where e.template_id is not null and x.template_id = e.template_id
  and x.status <> 'withdrawn' and x.flow is not null order by x.id desc limit 1) a on true;
revoke all on report.audit_plan_v1 from public;
