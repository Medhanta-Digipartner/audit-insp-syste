-- Owner 27 Dec 2026 (client demo feedback): CLEAR gets four sections: Internal audit, External audit, Vendor audit and
-- Gap assessment. This migration holds External audit and Vendor audit (D59, D61); Gap assessment only reads. Additive
-- only; it depends on nothing after 0007. The trail stays the one insert-only audit_trail (object_type 'external',
-- 'supplier', 'vendor_audit').

-- ---------- External audit (we get audited: regulators, customers, certification bodies) ----------
-- One row per external audit. report = the compliance report's state: {status: draft | reviewed | approved | submitted,
-- reviewed: {id, name, at}, approved: {id, name, at, meaning}, submitted: {date, note, id, name, at}}.
create table ext_audits (
  id bigint generated always as identity primary key,
  agency text not null check (btrim(agency) <> '' and length(agency) <= 120),
  audit_type text not null check (audit_type in ('regulatory', 'customer', 'certification')),
  title text not null check (btrim(title) <> '' and length(title) <= 200),
  body_name text not null default '',
  date_from date,
  date_to date,
  departments text[] not null default '{}',
  auditors text not null default '',
  outcome text not null default '',
  counts jsonb not null default '{}' check (jsonb_typeof(counts) = 'object'),
  response_due date,
  attachments text not null default '',
  status text not null default 'open' check (status in ('open', 'closed')),
  report jsonb not null default '{"status": "draft"}' check (jsonb_typeof(report) = 'object'),
  created_at timestamptz not null default now(),
  created_by text not null,
  updated_at timestamptz not null default now(),
  updated_by text not null
);

-- Observations of an external audit, with the compliance report's answer to each (root cause, correction, corrective
-- and preventive action, target completion date, owner, evidence). owner_id: the core employee picked (null = typed,
-- standalone). ai_draft: the answer was drafted by the AI and no person has checked it yet. When QMS is linked and the
-- CAPA was sent, the owner and TCD shown come from QMS (capa_v1), not from these columns.
create table ext_observations (
  id bigint generated always as identity primary key,
  audit_id bigint not null references ext_audits(id),
  no int not null check (no >= 1),
  text text not null check (btrim(text) <> ''),
  classification text not null check (classification in ('critical', 'major', 'minor', 'other')),
  department text not null default '',
  area text not null default '',
  sop_ref text not null default '',
  response_due date,
  root_cause text not null default '',
  correction text not null default '',
  corrective text not null default '',
  preventive text not null default '',
  tcd date,
  owner_id uuid,
  owner_name text not null default '',
  evidence text not null default '',
  ai_draft boolean not null default false,
  status text not null default 'open' check (status in ('open', 'closed')),
  closed_at timestamptz,
  closed_by text not null default '',
  closure_evidence text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null,
  unique (audit_id, no)
);
create index ext_observations_audit on ext_observations (audit_id);

-- CAPAs of external observations sent to QMS (one row per send, insert-only like capa_sends; a CAPA that QMS cancelled
-- is sent again as attempt + 1). The reference has the same form as an internal audit's (CLEAR-<n>-<m>, which the QMS
-- reader accepts); n = 9000000 + the external audit's id, so it never meets an internal audit's id.
create table ext_capa_sends (
  id bigint generated always as identity primary key,
  obs_id bigint not null references ext_observations(id),
  attempt integer not null default 1 check (attempt >= 1),
  ref text not null unique check (ref ~ '^CLEAR-9[0-9]{6,}-[0-9]+$'),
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
  unique (obs_id, attempt)
);
create trigger ext_capa_sends_insert_only before update or delete or truncate on ext_capa_sends
  for each statement execute function refuse_change();

-- The published view gets the external CAPAs as well (same columns, same order) and one column at the end:
-- source_kind = internal | external (a reader may use it to label the source; the QMS files both the same way today).
-- audit_id of an external row = the n of its reference (no internal audit has that id).
create or replace view report.capa_request_v1 with (security_barrier) as
select s.ref, s.audit_id, s.audit_name, s.site, s.audit_url, s.line_key as point_key, s.point_title, s.area, s.finding, s.grade,
  s.condition, s.observation, s.evidence, s.risks, s.clauses, s.sent_at, s.sent_by, s.attempt,
  now() as read_at, s.sent_at as data_as_of, 'internal'::text as source_kind
from public.capa_sends s
union all
select e.ref, split_part(e.ref, '-', 2)::bigint, e.audit_name, e.site, e.audit_url, 'E:' || e.obs_id, e.point_title, e.area, e.finding, e.grade,
  e.condition, e.observation, e.evidence, e.risks, e.clauses, e.sent_at, e.sent_by, e.attempt,
  now(), e.sent_at, 'external'::text
from public.ext_capa_sends e;
revoke all on report.capa_request_v1 from public;

-- ---------- Vendor audit (we audit our suppliers) ----------
-- Suppliers in CLEAR: picked from master data (md_id = master data supplier id, name and code as at saving) when linked,
-- else typed. risk = the answers of the risk questionnaire {criticality, history, regulatory}; risk_class and
-- frequency_months follow from it (D61). qual_status: the local qualification status (standalone); with QMS linked the
-- screens show QMS's supplier approval instead.
create table suppliers (
  id bigint generated always as identity primary key,
  name text not null check (btrim(name) <> '' and length(name) <= 200),
  code text not null default '',
  md_id uuid,
  address text not null default '',
  category text not null,
  materials text not null default '',
  risk jsonb not null default '{}' check (jsonb_typeof(risk) = 'object'),
  risk_class text not null check (risk_class in ('high', 'medium', 'low')),
  frequency_months int not null check (frequency_months between 1 and 120),
  qual_status text not null default 'pending' check (qual_status in ('approved', 'conditional', 'disqualified', 'pending')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by text not null,
  updated_at timestamptz not null default now(),
  updated_by text not null
);
create unique index suppliers_md on suppliers (md_id) where md_id is not null;

-- One vendor audit. auditors: [{id, name}] picked from core (names as at saving). checklist: [{topic, result: ok | obs |
-- na | '', note}]. status: planned -> issued (observations sent to the supplier) -> closed.
create table vendor_audits (
  id bigint generated always as identity primary key,
  supplier_id bigint not null references suppliers(id),
  title text not null check (btrim(title) <> ''),
  mode text not null default 'on-site' check (mode in ('on-site', 'remote', 'questionnaire')),
  planned_date date not null,
  done_date date,
  auditors jsonb not null default '[]' check (jsonb_typeof(auditors) = 'array'),
  scope text not null default '',
  checklist jsonb not null default '[]' check (jsonb_typeof(checklist) = 'array'),
  outcome text not null default '' check (outcome in ('', 'acceptable', 'acceptable with CAPA', 'not acceptable')),
  response_due date,
  status text not null default 'planned' check (status in ('planned', 'issued', 'closed')),
  closed_at timestamptz,
  closed_by text not null default '',
  created_at timestamptz not null default now(),
  created_by text not null,
  updated_at timestamptz not null default now(),
  updated_by text not null
);
create index vendor_audits_supplier on vendor_audits (supplier_id);

-- Observations given to the supplier, the supplier's answer (entered by our QA for the supplier: response, CAPA, the
-- supplier's target date, evidence) and our review (accepted / ask again) and closure (CAPA done, checked).
create table vendor_observations (
  id bigint generated always as identity primary key,
  audit_id bigint not null references vendor_audits(id),
  no int not null check (no >= 1),
  text text not null check (btrim(text) <> ''),
  classification text not null check (classification in ('critical', 'major', 'minor', 'other')),
  topic text not null default '',
  response_due date,
  response text not null default '',
  capa text not null default '',
  supplier_tcd date,
  evidence text not null default '',
  responded_at timestamptz,
  responded_by text not null default '',
  review text not null default '' check (review in ('', 'accepted', 'ask again')),
  review_note text not null default '',
  reviewed_at timestamptz,
  reviewed_by text not null default '',
  status text not null default 'open' check (status in ('open', 'closed')),
  closed_at timestamptz,
  closed_by text not null default '',
  closure_note text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null,
  unique (audit_id, no)
);
create index vendor_observations_audit on vendor_observations (audit_id);

-- Least privilege (D-17): these rows hold current state the app changes; the history is the audit trail.
do $$
begin
  if exists (select from pg_roles where rolname = 'audit_app') then
    grant update on ext_audits, ext_observations, suppliers, vendor_audits, vendor_observations to audit_app;
  end if;
end $$;
