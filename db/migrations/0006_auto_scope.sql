-- Owner 14 Dec 2026: an AUDITOR may run the Audit Assistant on his own audit points. scope = the point keys of such a run
-- (his auditor points when he pressed Run); null = the HoD's whole-audit run. Additive only; insert is granted on the
-- whole table already (0004), so the app may fill it on a new row and never changes it afterwards.
alter table auto_runs add column scope jsonb check (scope is null or jsonb_typeof(scope) = 'array');
