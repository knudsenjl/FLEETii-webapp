-- STAGING ONLY (2026-12-28, user decision): staging keeps only the last N
-- days of signal history for the cars that come from production (copied
-- customers and mirror customers). N = staging_settings 'signal_days',
-- default 7. Change it with one statement:
--   update public.staging_settings set value_int = 14, updated_at = now() where name = 'signal_days';
--
-- Used by:
-- - staging-signal-sync.mts: calls prune_staging_signal_history() after
--   each run (a batch at a time), so the table stays at about N days.
-- - the staging refresh: copies N days of history unless the workflow's
--   "signal_days" field overrides it (staging_signal_days()).
-- The demo customers' own history (2hire's test system, not re-fetchable)
-- is never pruned. Requires supabase/costumers_mirror_of.sql first.
-- Refuses to run anywhere but staging (fleetii_is_staging_database()).

do $$
begin
  if to_regprocedure('public.fleetii_is_staging_database()') is null or not public.fleetii_is_staging_database() then
    raise exception 'staging_signal_retention.sql is for the staging database only';
  end if;
end $$;

create table if not exists public.staging_settings (
  name text primary key,
  value_int integer not null,
  updated_at timestamptz not null default now(),
  constraint staging_settings_signal_days_range check (name <> 'signal_days' or value_int between 1 and 365)
);
comment on table public.staging_settings is 'Staging-only settings (not in production, not touched by the staging refresh).';

alter table public.staging_settings enable row level security;
-- No policies: only the service role (Functions) and postgres (the refresh) use it.
revoke all on public.staging_settings from anon, authenticated;
grant select, insert, update, delete on public.staging_settings to service_role;

insert into public.staging_settings (name, value_int) values ('signal_days', 7)
on conflict (name) do nothing;

/** The number of days of signal history staging keeps (default 7). */
create or replace function public.staging_signal_days()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select value_int from public.staging_settings where name = 'signal_days'), 7)
$$;

-- Deletes up to p_limit history rows older than staging_signal_days() for
-- the cars that come from production: cars of non-demo customers (the
-- copy) and of mirror customers. Uses the (vehicle_id, signal_timestamp)
-- index per car. Returns the number of rows deleted.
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
   where not c.demo or c.mirror_of_costumer_id is not null;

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

-- True while another session holds the refresh's EXCLUSIVE lock on the
-- signal history (scripts/refresh-staging/refresh-staging.mjs, "signal
-- writes paused"). staging-signal-sync asks this first and skips the minute
-- quietly instead of waiting into a statement timeout and an error alert
-- (added 2026-12-28). pg_locks is readable without extra rights; security
-- definer only keeps the answer independent of the caller.
create or replace function public.staging_signal_writes_paused()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from pg_catalog.pg_locks l
     where l.locktype = 'relation'
       and l.relation = 'public.vehicle_signal_history'::regclass
       and l.mode = 'ExclusiveLock'
       and l.granted
       and l.pid <> pg_catalog.pg_backend_pid()
  )
$$;

revoke execute on function public.staging_signal_days() from public, anon, authenticated;
revoke execute on function public.prune_staging_signal_history(integer) from public, anon, authenticated;
grant execute on function public.staging_signal_days() to service_role;
grant execute on function public.prune_staging_signal_history(integer) to service_role;
revoke execute on function public.staging_signal_writes_paused() from public, anon, authenticated;
grant execute on function public.staging_signal_writes_paused() to service_role;
