-- Owner 27 Dec 2026 (client demo): Internal audit gets an audit SCHEDULE (calendar of planned internal audits: which
-- department, when, which lead auditor) and AUDITOR QUALIFICATION (required items such as EU GMP, US FDA, Schedule M,
-- ALCOA+, ISO 19011 and the plant's audit SOP; results from TIDE training records when linked, else entered here;
-- external certificates and experience). Additive only (D58, D60).

-- ---------- schedule (D58) ----------
-- One planned internal audit: a department (the HoD's department list), a planned date, its lead auditor (a core
-- employee, name kept as at saving: PL-07). The template the HoD made from it links it to the real audit. Changes
-- (date, lead auditor, cancel) need a reason; each is an audit_trail row (object_type 'schedule'), never lost.
create table schedule_entries (
  id bigint generated always as identity primary key,
  department text not null check (btrim(department) <> '' and length(department) <= 80),
  planned_date date not null,
  lead_id uuid not null,
  lead_name text not null,
  note text not null default '' check (length(note) <= 500),
  template_id bigint references templates(id) on delete set null,
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz not null default now(),
  created_by text not null,
  updated_at timestamptz not null default now(),
  check ((cancelled_at is null) = (cancel_reason is null))
);
create index schedule_entries_date on schedule_entries (planned_date);
create unique index schedule_entries_template on schedule_entries (template_id) where template_id is not null;

-- ---------- auditor qualification (D60) ----------
-- The required items (HoD's list): each may name TIDE skill codes (report.training_v1 skill_code: a qualified, valid
-- record of any of them counts) and the QMS SOP behind it (shown with its revision in force). level: 'auditor' items
-- are needed by every auditor; 'lead' items only by lead auditors. Never deleted: deactivated.
create table qual_items (
  code text primary key check (code ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  title text not null check (btrim(title) <> '' and length(title) <= 120),
  level text not null default 'auditor' check (level in ('auditor', 'lead')),
  tide_codes text[] not null default '{}',
  sop_number text not null default '' check (length(sop_number) <= 40),
  position integer not null default 0,
  active boolean not null default true
);
insert into qual_items (code, title, level, tide_codes, sop_number, position) values
  ('EUGMP', 'EU GMP (EudraLex Volume 4)', 'auditor', '{AUD-EUGMP}', '', 1),
  ('USFDA', 'US FDA cGMP (21 CFR 210 / 211)', 'auditor', '{AUD-CFR211}', '', 2),
  ('SCHM', 'Revised Schedule M', 'auditor', '{AUD-SCHM}', '', 3),
  ('ALCOA', 'Data integrity – ALCOA+', 'auditor', '{SOP-QA-002,AUD-ALCOA}', 'SOP-QA-002', 4),
  ('AUDSOP', 'Self-inspection procedure (plant SOP)', 'auditor', '{SOP-QA-011}', 'SOP-QA-011', 5),
  ('ISO19011', 'Auditing management systems – ISO 19011', 'lead', '{AUD-ISO19011}', 'SOP-QA-030', 6);

-- One row of settings: requalification period, "due" window, audits a lead auditor needs, block a never-qualified lead.
create table qual_settings (
  one boolean primary key default true check (one),
  requal_months integer not null default 24 check (requal_months between 1 and 120),
  due_days integer not null default 30 check (due_days between 0 and 365),
  lead_min_audits integer not null default 3 check (lead_min_audits between 0 and 50),
  block_unqualified boolean not null default true
);
insert into qual_settings default values;

-- Records entered in CLEAR: a test result (standalone, or an item without TIDE codes), an external certificate (e.g. an
-- ISO 19011 lead auditor course; may count for an item) or audits done before CLEAR (experience). Never edited or
-- deleted: a wrong record is withdrawn with a reason (kept, no longer counted).
create table qual_records (
  id bigint generated always as identity primary key,
  person_id uuid not null,
  person_name text not null,
  kind text not null check (kind in ('test', 'certificate', 'experience')),
  item_code text references qual_items(code),
  title text not null default '' check (length(title) <= 200),
  done_on date not null,
  score numeric(5, 1) check (score between 0 and 100),
  passed boolean not null default true,
  valid_until date check (valid_until >= done_on),
  audits integer check (audits between 0 and 500),
  evidence_ref text not null default '' check (length(evidence_ref) <= 200),
  recorded_at timestamptz not null default now(),
  recorded_by text not null,
  withdrawn_at timestamptz,
  withdrawn_by text,
  withdraw_reason text,
  check (kind <> 'test' or item_code is not null),
  check (kind <> 'experience' or audits is not null),
  check ((withdrawn_at is null) = (withdrawn_by is null) and (withdrawn_at is null) = (withdraw_reason is null))
);
create index qual_records_person on qual_records (person_id);

-- Least privilege (D-17): select + insert come from the platform's defaults; only these changes are granted.
do $$
begin
  if exists (select from pg_roles where rolname = 'audit_app') then
    grant update (planned_date, lead_id, lead_name, note, template_id, cancelled_at, cancel_reason, updated_at) on schedule_entries to audit_app;
    grant update (title, level, tide_codes, sop_number, position, active) on qual_items to audit_app;
    grant update (requal_months, due_days, lead_min_audits, block_unqualified) on qual_settings to audit_app;
    grant update (withdrawn_at, withdrawn_by, withdraw_reason) on qual_records to audit_app;
  end if;
end $$;
