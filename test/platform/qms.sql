-- Stand-in for the QMS database (runs as qms_owner). Same report.document_text_v1 columns as the QMS (migration 0021,
-- QMS D-33): the sections of the documents in force. Not the QMS's real tables.
create table doc_section (number text not null, revision text not null, title text not null, type text not null default 'SOP',
  status text not null default 'effective', effective_date date, section_no text not null, section_title text not null,
  section_text text not null, section_position int not null, filename text not null default 'sop.pdf', read_at_ts timestamptz not null default now());
create view report.document_text_v1 with (security_barrier) as
select number, revision, title, type, status, effective_date, section_no, section_title, section_text, now() as read_at,
  read_at_ts as data_as_of, section_position, filename from doc_section where status in ('effective', 'superseded-pending');
revoke all on report.document_text_v1 from public;
-- Owner 14 Dec 2026 (CAPAs to QMS): the QMS CAPAs as report.capa_v1 publishes them (QMS 0013/0016; the columns CLEAR reads).
-- A test files and accepts a sent CAPA by inserting a row here (the real QMS files it from audit's capa_request_v1).
create table qcapa (capa_number text primary key, title text, status text not null, status_text text not null, source_ref text);
create view report.capa_v1 with (security_barrier) as
select capa_number, title, status, status_text, 'audit'::text as source_kind, source_ref from qcapa;
revoke all on report.capa_v1 from public;
-- Part B (owner 27 Dec 2026, D59 / D61): the rest of report.capa_v1's columns (QMS 0013/0015, same order), capa_extension_v1
-- (QMS 0016) and supplier_approval_v1 (QMS 0012), with the columns CLEAR reads. Tests set the rows directly.
alter table qcapa add column owner_name text, add column due_date date, add column closed_at timestamptz, add column plan_owner_name text, add column capa_due_date date;
create or replace view report.capa_v1 with (security_barrier) as
select capa_number, title, status, status_text, 'audit'::text as source_kind, source_ref, owner_name, due_date, closed_at, null::boolean as effective,
  now() as data_as_of, capa_due_date, null::date as effectiveness_due_date, plan_owner_name from qcapa;
create table qcapa_ext (capa_number text not null, due_kind text not null default 'capa_due', old_due_date date, new_due_date date, reason text, changed_by text, changed_at timestamptz not null default now());
create view report.capa_extension_v1 with (security_barrier) as
select capa_number, due_kind, old_due_date, new_due_date, new_due_date > old_due_date as moved_later, reason, changed_by, changed_at,
  null::text as correction_approved_by, null::timestamptz as correction_approved_at, 2 as step_version, now() as read_at, changed_at as data_as_of from qcapa_ext;
create table qsupplier (material_id uuid not null default gen_random_uuid(), supplier_id uuid not null, status text not null, approved_until date, record_number text);
create view report.supplier_approval_v1 with (security_barrier) as
select material_id, supplier_id as manufacturer_id, supplier_id, false as is_broker, status, approved_until, false as reduced_testing_approved,
  null::date as reduced_testing_approved_at, now() as data_as_of, record_number from qsupplier;
revoke all on report.capa_extension_v1, report.supplier_approval_v1 from public;
