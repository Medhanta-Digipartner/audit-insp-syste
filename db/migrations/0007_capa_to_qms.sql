-- Owner 14 Dec 2026: the final approver sends the audit's CAPAs to QMS ("Send all CAPAs to QMS"); QMS files each one
-- once as a QMS CAPA (QCAPA, source "Self-inspection / audit", source reference = the CLEAR reference) and its QA approves
-- the plan as for any CAPA. CLEAR reads QMS's report.capa_v1 by that reference to show the QMS number and status; the
-- approver can approve or reject the closure only when every CAPA is accepted in QMS. Additive only.
-- The platform pattern (databsee D-25, D-31): nothing is written across databases; CLEAR publishes what was sent and QMS
-- reads it through its link.

-- One row per CAPA sent: a not-met point of an audit, with the words as at sending (PL-07). Insert-only (PL-06): a CAPA
-- that QMS cancelled (plan rejected) is sent again as a new row (attempt + 1) with a new reference.
create table capa_sends (
  id bigint generated always as identity primary key,
  audit_id bigint not null references audits(id),
  line_key text not null,
  attempt integer not null default 1 check (attempt >= 1),
  ref text not null unique check (ref ~ '^CLEAR-[0-9]+-[0-9]+$'),
  audit_name text not null,
  site text not null default '',
  audit_url text not null default '',
  point_title text not null,
  area text not null default '',
  finding text not null,
  grade text not null default '',
  condition text not null default '',
  observation text not null default '',
  evidence text not null default '',
  risks jsonb not null default '[]' check (jsonb_typeof(risks) = 'array'),
  clauses text not null default '',
  sent_at timestamptz not null default now(),
  sent_by_id uuid,
  sent_by text not null,
  unique (audit_id, line_key, attempt)
);
create index capa_sends_audit on capa_sends (audit_id);
create trigger capa_sends_insert_only before update or delete or truncate on capa_sends
  for each statement execute function refuse_change();

-- Published for QMS (manifest "publishes"): no grant here; a linked reader gets SELECT only while its link is on
-- (platform.set_link). Columns may be added at the end, never renamed or removed (a breaking change is _v2).
-- risks: [{risk, level, mitigation}] = the point's risk rows (mitigation = "Remediation / CAPA"), accepted by the verifier
-- and the re-verifier. clauses: the regulation references of the point. audit_url: the audit in CLEAR.
create view report.capa_request_v1 with (security_barrier) as
select s.ref, s.audit_id, s.audit_name, s.site, s.audit_url, s.line_key as point_key, s.point_title, s.area, s.finding, s.grade,
  s.condition, s.observation, s.evidence, s.risks, s.clauses, s.sent_at, s.sent_by, s.attempt,
  now() as read_at, s.sent_at as data_as_of
from public.capa_sends s;
revoke all on report.capa_request_v1 from public;
