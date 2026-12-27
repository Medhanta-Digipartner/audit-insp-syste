-- Stand-in for TIDE's database (recruitment; runs as recruitment_owner). Same report.training_v1 columns as TIDE
-- (migrations 0010 + 0017, D-81 / D-89: the newest approved, not withdrawn record per person and skill). Not TIDE's
-- real tables. A test adds a training record by inserting a row here (the real TIDE records it with trainer + approval).
create table training (person_id uuid not null, person_login text not null default '', person_name text not null, skill_code text not null,
  skill_title text not null, trained_on date not null, valid_until date, result text not null default 'qualified' check (result in ('qualified', 'not_qualified')),
  trainer text not null default 'Trainer', approved_at timestamptz not null default now(), primary key (person_id, skill_code));
create view report.training_v1 with (security_barrier) as
select person_id, person_login, person_name, skill_code, skill_title, trained_on, valid_until,
  result = 'qualified' and (valid_until is null or valid_until >= (now() at time zone 'Asia/Kolkata')::date) as qualified,
  approved_at, now() as read_at, approved_at as data_as_of, trainer, null::text as department, null::text as role, null::uuid as trainer_id,
  false as skill_from_qms, result as assessment_result, true as trainer_qualified_on_skill, null::uuid as approved_by_id
from training;
revoke all on report.training_v1 from public;
