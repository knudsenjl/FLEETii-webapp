-- Database part of the LOW findings from code review 2026-12-27 (doc/code-review-2026-12-27.md):
--   L3  indexes on foreign keys; the duplicate unique key on departments;
--       auth.uid() evaluated once per query instead of once per row in RLS.
--   L4  is_setting_tilladt / user_belongs_to_costumer no longer answer about
--       other costumers' users; the dead current_department()/current_email() go.
--   L22 error_alerts rows older than 30 days are pruned.
-- Run in the Supabase SQL editor on staging first, then production. Safe to
-- re-run. Needs supabase/department_access_simple.sql already applied
-- (can_access_department).
begin;

-- ---------------------------------------------------------------------------
-- L3a. An index on every single-column foreign key that has none. Postgres
-- doesn't create them automatically; without one, a join or a delete on the
-- referenced row scans the whole child table. (user_profiles.active_department_id
-- is left out: drop_active_department.sql removes that column.)
-- ---------------------------------------------------------------------------
create index if not exists booking_guests_created_by_idx on public.booking_guests (created_by);
create index if not exists bookings_department_id_idx on public.bookings (department_id);
create index if not exists bookings_user_id_idx on public.bookings (user_id);
create index if not exists costumer_orders_costumer_id_idx on public.costumer_orders (costumer_id);
create index if not exists costumer_orders_department_id_idx on public.costumer_orders (department_id);
create index if not exists department_settings_department_id_idx on public.department_settings (department_id);
create index if not exists departments_costumer_id_idx on public.departments (costumer_id);
create index if not exists user_departments_department_id_idx on public.user_departments (department_id);
create index if not exists user_profiles_costumer_id_idx on public.user_profiles (costumer_id);
create index if not exists user_profiles_department_id_idx on public.user_profiles (department_id);
create index if not exists user_settings_user_id_idx on public.user_settings (user_id);
create index if not exists vehicle_departments_department_id_idx on public.vehicle_departments (department_id);
create index if not exists vehicle_profiles_costumer_id_idx on public.vehicle_profiles (costumer_id);
create index if not exists vehicle_profiles_department_id_idx on public.vehicle_profiles (department_id);

-- ---------------------------------------------------------------------------
-- L3b. departments_department_id_key is a second unique index on the primary
-- key column. Every foreign key to departments happens to be bound to it, so
-- they are dropped and re-created (same definitions, ON DELETE rules kept)
-- before it goes; Postgres then binds them to the primary key.
-- ---------------------------------------------------------------------------
do $$
declare
  fk record;
  definitions text[] := '{}';
  tables text[] := '{}';
  names text[] := '{}';
  i int;
begin
  if to_regclass('public.departments_department_id_key') is null then
    return;
  end if;
  for fk in
    select conname, conrelid::regclass::text as tbl, pg_get_constraintdef(oid) as def
    from pg_constraint
    where contype = 'f' and conindid = 'public.departments_department_id_key'::regclass
  loop
    names := names || fk.conname::text;
    tables := tables || fk.tbl;
    definitions := definitions || fk.def;
    execute format('alter table %s drop constraint %I', fk.tbl, fk.conname);
  end loop;

  alter table public.departments drop constraint departments_department_id_key;

  for i in 1 .. coalesce(array_length(names, 1), 0) loop
    execute format('alter table %s add constraint %I %s', tables[i], names[i], definitions[i]);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- L3c. RLS: `auth.uid()` -> `(select auth.uid())`, so Postgres evaluates it
-- once per query instead of once per row (Supabase's documented advice).
-- Rewrites every public policy that still calls it bare; the meaning is
-- unchanged. Re-running finds nothing left to rewrite.
-- ---------------------------------------------------------------------------
do $$
declare
  p record;
  pattern constant text := '(?<!SELECT )auth\.uid\(\)';
  new_qual text;
  new_check text;
  stmt text;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') ~ pattern or coalesce(with_check, '') ~ pattern)
  loop
    new_qual := regexp_replace(p.qual, pattern, '(SELECT auth.uid())', 'g');
    new_check := regexp_replace(p.with_check, pattern, '(SELECT auth.uid())', 'g');
    stmt := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if new_qual is not null then
      stmt := stmt || format(' using (%s)', new_qual);
    end if;
    if new_check is not null then
      stmt := stmt || format(' with check (%s)', new_check);
    end if;
    execute stmt;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- L4a. is_setting_tilladt(setting, user, department) is SECURITY DEFINER and
-- callable by any logged-in user, so it told anyone another user's or another
-- department's Tillad_* limits. It now answers only about the caller
-- themselves, or for a sysadm, or for an admin/receptionist about one of their
-- own departments — every case the RLS policies need (they always pass the
-- caller's own user_id). auth.uid() is null for the service role and in
-- triggers, which keep the full answer. Anyone else gets false.
-- ---------------------------------------------------------------------------
create or replace function public.is_setting_tilladt(setting_name text, target_user_id uuid, target_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case
    when not (
      auth.uid() is null
      or target_user_id = auth.uid()
      or public.is_sysadm()
      or ((public.is_admin() or public.is_receptionist()) and public.can_access_department(target_department_id))
    ) then false
    when exists (
      select 1 from public.user_settings
      where name = setting_name and user_id = target_user_id
    ) then coalesce(
      (select value_bool from public.user_settings
       where name = setting_name and user_id = target_user_id),
      false
    )
    else coalesce(
      (select value_bool from public.department_settings
       where name = setting_name and department_id = target_department_id),
      false
    )
  end;
$function$;

-- ---------------------------------------------------------------------------
-- L4b. user_belongs_to_costumer(user, costumer) told anyone whether any user
-- belongs to any costumer. Only the caller's own costumer may be asked about
-- now (all the user_departments insert policy does), plus sysadm and the
-- service role.
-- ---------------------------------------------------------------------------
create or replace function public.user_belongs_to_costumer(target_user_id uuid, target_costumer_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select (auth.uid() is null or public.is_sysadm() or target_costumer_id = public.current_costumer_id())
    and exists (
      select 1 from public.user_profiles
      where user_id = target_user_id and costumer_id = target_costumer_id
    );
$function$;

-- L4c. Dead helpers: no policy, function, view or client code calls them.
drop function if exists public.current_department();
drop function if exists public.current_email();

-- ---------------------------------------------------------------------------
-- L22. error_alerts kept one row per error type forever. claim_error_alert
-- now first deletes rows untouched for 30 days (far past any 1-hour window,
-- so throttling is unaffected). Otherwise identical to supabase/error_alerts.sql.
-- ---------------------------------------------------------------------------
create or replace function public.claim_error_alert(
  p_fingerprint text,
  p_message text,
  p_window interval default interval '1 hour'
)
returns table (send boolean, suppressed integer)
language plpgsql
set search_path = public
as $$
declare
  previous_sent timestamptz;
  previous_suppressed integer;
begin
  delete from public.error_alerts where updated_at < now() - interval '30 days';

  select e.last_sent_at, e.suppressed_count
    into previous_sent, previous_suppressed
    from public.error_alerts e
   where e.fingerprint = p_fingerprint;

  insert into public.error_alerts as e (fingerprint, last_sent_at, suppressed_count, last_message, updated_at)
  values (p_fingerprint, now(), 0, left(p_message, 2000), now())
  on conflict (fingerprint) do update
    set last_sent_at = case when e.last_sent_at < now() - p_window then now() else e.last_sent_at end,
        suppressed_count = case when e.last_sent_at < now() - p_window then 0 else e.suppressed_count + 1 end,
        last_message = excluded.last_message,
        updated_at = now()
  returning (e.suppressed_count = 0 and e.last_sent_at = now()) into send;

  suppressed := case when send then coalesce(previous_suppressed, 0) else 0 end;
  return next;
end;
$$;

commit;
