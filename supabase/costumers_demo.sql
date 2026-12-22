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
-- its own. authenticated may read it (for a DEMO label); nobody but the
-- service role may change it — it is set by SQL (or a later sysadm tool).
-- anon gets nothing. service_role already has table-level rights.
--
-- Run in the Supabase SQL editor on BOTH environments, BEFORE deploying the
-- code that reads it (resolveTwoHireCredentials selects it on every 2hire
-- call). Safe to run more than once.

alter table public.costumers
  add column if not exists demo boolean not null default false;

comment on column public.costumers.demo is
  'Demo customer: exists only in staging; the only customers that may use 2hire there. Always false in production.';

grant select (demo) on public.costumers to authenticated;
