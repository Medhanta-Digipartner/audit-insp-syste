-- Round 1 of moving the CLEAR website onto the platform (owner 10 Dec 2026): the roles flow, need-to-know access and
-- the Audit Assistant report page. Additive only: existing templates are final, existing audits stay one-person audits
-- (flow null), existing trail rows keep their columns.

-- Template hand-over: the HoD makes the shell and hands it to a lead auditor (a core employee, name kept as at
-- saving, PL-07), who sets the points and finalises it. Audits start only from a final template.
alter table templates add column site text not null default '';
alter table templates add column lead_id uuid;
alter table templates add column lead_name text not null default '';
alter table templates add column status text not null default 'final' check (status in ('with_lead', 'final'));

-- Internal audit: flow = {lead, areas {area: {answerer, dept, verifier, vdept, reverifier, rdept}}, lines {key:
-- {answerer, dept}}, names {employee id: name as at saving}}; people are core employee ids. Null = one-person audit.
alter table audits add column flow jsonb;

-- Audit trail per audit line: the line, its state from -> to, and the signed-in person's login.
alter table audit_trail add column line_key text not null default '';
alter table audit_trail add column from_state text not null default '';
alter table audit_trail add column to_state text not null default '';
alter table audit_trail add column user_login text not null default '';
create index audit_trail_object on audit_trail (object_type, object_id, id);

-- Departments for the three department columns: a typed list kept by the HoD (master data publishes no department view).
create table departments (
  name text primary key check (btrim(name) <> '' and length(name) <= 80)
);

-- Attachments per audit line. The file is kept in the database (no volume to back up separately); removing one is
-- soft: the row and its content stay for the record.
create table attachments (
  id bigint generated always as identity primary key,
  audit_id bigint not null references audits,
  line_key text not null,
  name text not null,
  size int not null,
  sha256 text not null,
  content bytea not null,
  added_at timestamptz not null default now(),
  added_by_id uuid not null,
  added_by text not null,
  removed_at timestamptz,
  removed_by text
);
create index attachments_audit on attachments (audit_id) where removed_at is null;

-- Audit Assistant runs: one row per run (counts + findings) for the report page. Round 1 only reads them; the runs
-- themselves (and the app's right to finish a run row) come with the Audit Assistant on the platform's views.
create table auto_runs (
  id bigint generated always as identity primary key,
  audit_id bigint not null references audits,
  started timestamptz not null default now(),
  finished timestamptz,
  by_id uuid,
  by_name text not null,
  period_from date not null,
  period_to date not null,
  status text not null,
  source text not null default 'web',
  card_set text not null default '',
  rule_version text not null default '',
  counts jsonb not null default '{}',
  drafted int not null default 0,
  skipped int not null default 0,
  risk_done int not null default 0,
  message text not null default '',
  findings jsonb not null default '[]',
  report text not null default '',
  file_sha text not null default ''
);
create index auto_runs_audit on auto_runs (audit_id, id);

do $$
begin
  if exists (select from pg_roles where rolname = 'audit_app') then
    grant delete on departments to audit_app;
    grant update (removed_at, removed_by) on attachments to audit_app;
  end if;
end $$;
