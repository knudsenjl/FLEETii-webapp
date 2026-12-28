-- Live demo customer (2026-12-28): marks a STAGING demo customer as the
-- mirror of a PRODUCTION customer. The staging refresh
-- (scripts/refresh-staging/refresh-staging.mjs) then copies that production
-- customer's cars into this demo customer (same vehicle ids, production's
-- 2hire credentials), and commands for them go to 2hire's production host
-- (_shared/twoHireCredentials.ts). Used for FLEETii's own sales cars.
--
-- Apply on BOTH databases: the refresh requires the copied tables to have
-- the same columns in both. On production the column always stays null.
--
-- Who may set it: only a sysadm (costumers' INSERT/UPDATE policies are
-- sysadm-only). No SELECT grant for authenticated: the app never reads it,
-- only the Functions (service role).

alter table public.costumers
  add column if not exists mirror_of_costumer_id uuid;

comment on column public.costumers.mirror_of_costumer_id is
  'Staging only: the production customer whose cars this demo customer mirrors (live demo customer). Always null in production.';

-- Only a demo customer can be a mirror, and not of itself.
alter table public.costumers drop constraint if exists costumers_mirror_only_demo;
alter table public.costumers add constraint costumers_mirror_only_demo
  check (mirror_of_costumer_id is null or (demo and mirror_of_costumer_id <> costumer_id));

-- One mirror per production customer (two would fight over the same cars).
create unique index if not exists costumers_mirror_of_costumer_id_key
  on public.costumers (mirror_of_costumer_id) where mirror_of_costumer_id is not null;

-- Check afterwards, on both databases:
--   select column_name from information_schema.columns
--    where table_schema = 'public' and table_name = 'costumers' and column_name = 'mirror_of_costumer_id';
