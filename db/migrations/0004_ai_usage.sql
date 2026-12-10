-- Round 2 of moving the CLEAR website onto the platform (lead 10 Dec 2026): the AI features behind per-feature
-- settings, and the app's right to finish Audit Assistant runs (round 3 writes them). Additive only.

-- Spend ledger of the AI features (risk suggestions, SOP finder, Ask, fix advice): one row per finished engine call,
-- with its cost as the engine reported it. The app refuses a new call when the recorded total of that feature would
-- pass its cap (setting AI_<FEATURE>_CAP_USD). No observation, question or answer text is kept here: only who, when,
-- which audit and line, the outcome and the cost. Insert-only (PL-06).
create table ai_usage (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  feature text not null check (feature in ('risk', 'sop', 'ask', 'fix')),
  employee_id uuid,
  audit_id bigint,
  line_key text not null default '',
  status text not null check (length(status) <= 40),
  cost_usd numeric(10, 4) not null default 0 check (cost_usd >= 0),
  seconds numeric(8, 1),
  model text not null default '' check (length(model) <= 80)
);
create index ai_usage_feature on ai_usage (feature);
create trigger ai_usage_insert_only before update or delete or truncate on ai_usage
  for each statement execute function refuse_change();

-- Round 3 (lead 10 Dec): the app starts an Audit Assistant run (insert, already granted by default) and finishes it.
do $$
begin
  if exists (select from pg_roles where rolname = 'audit_app') then
    grant insert on auto_runs to audit_app;
    grant update (finished, status, card_set, rule_version, counts, drafted, skipped, risk_done, message, findings, report, file_sha)
      on auto_runs to audit_app;
  end if;
end $$;
