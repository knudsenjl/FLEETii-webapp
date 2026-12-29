-- STAGING ONLY. Mirroring per car instead of per customer (2026-12-29).
--
-- Until now every car of a mirror customer (costumers.mirror_of_costumer_id,
-- see costumers_mirror_of.sql) counted as one of production's own cars. The
-- demo customer is to hold both the mirrored sales cars and cars from
-- 2hire's test system, so the mark moves to the car:
--   staging_mirrored_vehicles    the cars that come from production.
--   staging_mirror_credentials   production's 2hire login for those cars.
-- The customer's own twohire_client_id/secret are then free to hold the 2hire
-- TEST login, used for all its other cars (_shared/twoHireCredentials.ts).
--
-- Both tables are filled by the staging refresh
-- (scripts/refresh-staging/refresh-staging.mjs). They exist only on staging,
-- so production needs no change.
--
-- Run it BEFORE deploying the code that reads the tables, and before any
-- test-system car is moved into a mirror customer: the first run marks every
-- car the mirror customers have at that moment. Safe to run again.

do $$
begin
  if to_regprocedure('public.fleetii_is_staging_database()') is null or not public.fleetii_is_staging_database() then
    raise exception 'staging_mirrored_vehicles.sql is for the staging database only';
  end if;
end $$;

create table if not exists public.staging_mirrored_vehicles (
  vehicle_id uuid primary key references public.vehicle_profiles (vehicle_id) on delete cascade
);
comment on table public.staging_mirrored_vehicles is
  'Staging only: cars mirrored from production (same vehicle ids). Maintained by the staging refresh.';

create table if not exists public.staging_mirror_credentials (
  costumer_id uuid primary key references public.costumers (costumer_id) on delete cascade,
  client_id text not null,
  client_secret text not null
);
comment on table public.staging_mirror_credentials is
  'Staging only: production''s 2hire login for a mirror customer''s mirrored cars. Maintained by the staging refresh.';

-- Only the Functions (service role) use them; RLS on with no policies.
alter table public.staging_mirrored_vehicles enable row level security;
alter table public.staging_mirror_credentials enable row level security;
revoke all on public.staging_mirrored_vehicles from anon, authenticated;
revoke all on public.staging_mirror_credentials from anon, authenticated;
grant select, insert, update, delete on public.staging_mirrored_vehicles to service_role;
grant select, insert, update, delete on public.staging_mirror_credentials to service_role;

-- First run only: today's state, where all of a mirror customer's cars are
-- mirrored and its own columns hold production's login.
insert into public.staging_mirrored_vehicles (vehicle_id)
select v.vehicle_id
  from public.vehicle_profiles v
  join public.costumers c on c.costumer_id = v.costumer_id
 where c.demo and c.mirror_of_costumer_id is not null
   and not exists (select 1 from public.staging_mirrored_vehicles);

insert into public.staging_mirror_credentials (costumer_id, client_id, client_secret)
select c.costumer_id, c.twohire_client_id, c.twohire_client_secret
  from public.costumers c
 where c.demo and c.mirror_of_costumer_id is not null
   and c.twohire_client_id is not null and c.twohire_client_secret is not null
   and not exists (select 1 from public.staging_mirror_credentials);

/**
 * As in staging_signal_retention.sql, but it trims the copied customers' cars
 * and the MIRRORED cars only, so a mirror customer's test-system cars keep
 * their history (it can't be fetched again).
 */
create or replace function public.prune_staging_signal_history(p_limit integer default 5000)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  deleted integer;
  vehicle_ids uuid[];
begin
  if not public.fleetii_is_staging_database() then
    raise exception 'prune_staging_signal_history: staging only';
  end if;
  select coalesce(array_agg(v.vehicle_id), '{}')
    into vehicle_ids
    from public.vehicle_profiles v
    join public.costumers c on c.costumer_id = v.costumer_id
   where not c.demo
      or exists (select 1 from public.staging_mirrored_vehicles m where m.vehicle_id = v.vehicle_id);

  with doomed as (
    select h.ctid
      from public.vehicle_signal_history h
     where h.vehicle_id = any (vehicle_ids)
       and h.signal_timestamp < now() - make_interval(days => public.staging_signal_days())
     limit greatest(p_limit, 0)
  )
  delete from public.vehicle_signal_history h using doomed d where h.ctid = d.ctid;
  get diagnostics deleted = row_count;
  return deleted;
end
$$;

revoke execute on function public.prune_staging_signal_history(integer) from public, anon, authenticated;
grant execute on function public.prune_staging_signal_history(integer) to service_role;
