-- Round 3 of moving the CLEAR website onto the platform (lead 10 Dec 2026): the Audit Assistant runs on this
-- installation's own report views through the CLEAR AI bridge. Additive only.

-- The bridge's job id of a run (the run goes on in the background for minutes to hours; after an app restart the app
-- finds its running rows and asks the bridge again). Status of a row: running (engine) -> risks (drafts written, AI
-- risk step going) -> done; or failed / interrupted.
alter table auto_runs add column engine_job text not null default '' check (length(engine_job) <= 40);

-- The risk step of a run is counted in the AI spend ledger as feature 'auto' (cap AI_AUTO_RUN_CAP_USD per run).
alter table ai_usage drop constraint ai_usage_feature_check;
alter table ai_usage add constraint ai_usage_feature_check check (feature in ('risk', 'sop', 'ask', 'fix', 'auto'));

do $$
begin
  if exists (select from pg_roles where rolname = 'audit_app') then
    grant update (engine_job) on auto_runs to audit_app;
  end if;
end $$;
