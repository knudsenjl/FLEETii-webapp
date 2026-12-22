-- Adds costumers.demo (2026-12-22): marks a demo customer, the first step of
-- the staging rework (staging = a refreshed copy of production + demo
-- customers that exist only in staging; see netlify/functions/_shared/
-- environment.ts).
--
-- On staging, 2hire may only be used for demo customers: resolveTwoHireCredentials
-- (netlify/functions/_shared/twoHireCredentials.ts) refuses every other
-- customer there, so a copy of production can never command a real
-- customer's car. On production the flag is always false and changes
-- nothing.
--
-- Grants: costumers has no table-level SELECT for clients, only column
-- grants (see costumers_add_twohire_credentials.sql), so the new column needs
-- its own: authenticated may read it (for a DEMO label). Changing it needs no
-- grant of its own: costumers' existing table-level INSERT/UPDATE grants
-- (authenticated, and anon) already cover every column, and a column-level
-- revoke can't narrow those. The RLS policies decide instead: only a sysadm
-- may insert or update costumers (costumers_insert_sysadm /
-- costumers_update_sysadm), and anon has no policy at all. The staging
-- refresh forces demo = false on every customer copied from production, so a
-- value set there never carries over.
--
-- Applied on staging and production 2026-12-22, before the code that reads
-- it (resolveTwoHireCredentials selects it on every 2hire call). Safe to run
-- more than once.

alter table public.costumers
  add column if not exists demo boolean not null default false;

comment on column public.costumers.demo is
  'Demo customer: exists only in staging; the only customers that may use 2hire there. Always false in production.';

grant select (demo) on public.costumers to authenticated;
