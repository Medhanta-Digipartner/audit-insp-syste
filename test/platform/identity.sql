-- Stand-in for core's identity database (runs as identity_owner). Same report.employee_v1 columns as core.
create table employee (id uuid primary key default gen_random_uuid(), login text not null unique, full_name text not null,
  active boolean not null default true, changed_at timestamptz not null default now());
create view report.employee_v1 with (security_barrier) as
select id, login, full_name, active, now() as read_at, changed_at as data_as_of from employee;
revoke all on report.employee_v1 from public;
-- Same report.permission_grant_v1 columns as core (rel-170 db/identity 0012): the codes each employee holds now.
create table permission_grant (employee_id uuid not null references employee, product text not null, code text not null,
  granted_at timestamptz not null default now(), primary key (employee_id, code));
create view report.permission_grant_v1 with (security_barrier) as
select employee_id, product, code, now() as read_at, granted_at as data_as_of from permission_grant;
revoke all on report.permission_grant_v1 from public;
