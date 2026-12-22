-- STAGING ONLY — NEVER run this on production.
--
-- Marks every customer that exists in the staging database today as a demo
-- customer (user decision 2026-12-22: the current staging customers become
-- the demo customers of the new staging setup). Run after costumers_demo.sql.
-- Applied on staging 2026-12-22: Alpha Group, Beta Group, Delta Group and
-- FLEETii are demo customers.
--
-- The guard below refuses to run anywhere but the staging database:
-- fleetii_is_staging_database() exists only there
-- (staging_environment_marker.sql), so on production the call fails and
-- nothing is changed.

do $$
begin
  if not public.fleetii_is_staging_database() then
    raise exception 'Kun til staging-databasen.';
  end if;
  update public.costumers set demo = true where demo is distinct from true;
end $$;
