-- Stand-in for the QMS database (runs as qms_owner). Same report.document_text_v1 columns as the QMS (migration 0021,
-- QMS D-33): the sections of the documents in force. Not the QMS's real tables.
create table doc_section (number text not null, revision text not null, title text not null, type text not null default 'SOP',
  status text not null default 'effective', effective_date date, section_no text not null, section_title text not null,
  section_text text not null, section_position int not null, filename text not null default 'sop.pdf', read_at_ts timestamptz not null default now());
create view report.document_text_v1 with (security_barrier) as
select number, revision, title, type, status, effective_date, section_no, section_title, section_text, now() as read_at,
  read_at_ts as data_as_of, section_position, filename from doc_section where status in ('effective', 'superseded-pending');
revoke all on report.document_text_v1 from public;
