-- 2026-12-28: removes table grants on public.costumers that production had
-- and staging didn't (found while applying costumers_mirror_of.sql). anon
-- had DELETE/INSERT/REFERENCES/TRIGGER/TRUNCATE/UPDATE and authenticated the
-- same six. Not reachable through the Data API (RLS has no anon or DELETE
-- policies, and TRUNCATE isn't exposed), but more than the app needs.
-- After this, both databases have: authenticated INSERT, UPDATE (sysadm-only
-- by RLS: costumers_insert_sysadm / costumers_update_sysadm), service_role
-- everything. SELECT for authenticated is column-level (unchanged).
--
-- Applied on production 2026-12-28; staging already had these grants.
revoke delete, truncate, trigger, references on public.costumers from anon, authenticated;
revoke insert, update on public.costumers from anon;
