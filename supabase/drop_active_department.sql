-- drop_active_department.sql
--
-- Step 5 of the "simple department selection" redesign: removes the retired
-- Data Filter's saved department choice from the database.
--   * user_profiles.active_department_id (column, FK, column grants)
--   * current_department_id()  (replaced by can_access_department(), see
--     department_access_simple.sql, which must already be applied)
--   * user_profiles_update_own_department: the policy that only existed so a
--     user could write active_department_id (the only user_profiles column
--     `authenticated` may UPDATE), so it is dead once the column is gone.
--   * purge_costumer() is recreated without its active_department_id clause.
--
-- !! DO NOT APPLY until the new client (without active_department_id in its
-- !! profile select, and without switch-department.mts) is LIVE on that
-- !! environment. The old client selects the column and would fail to load
-- !! every profile, i.e. nobody could log in.
--
-- In the same change, remove the active_department_id writes in:
--   * scripts/refresh-staging/refresh-staging.mjs (~lines 245-253, 365, 405-407)
--   * netlify/functions/delete-draft-costumer.mts (~line 114)
-- refresh-staging copies production into staging, so apply this to both
-- environments together (or production first) — otherwise the copy step
-- meets a column that only one side has.
--
-- Afterwards, on both environments:
--   * diff information_schema.role_table_grants for public.user_profiles
--     between staging and production (they should match);
--   * confirm `select count(*) from pg_policies where coalesce(qual,'') ||
--     coalesce(with_check,'') ~ '(current_department_id|active_department_id)'`
--     returns 0.

begin;

-- 1. Preflight: refuse if anything other than the known dependants still
--    uses the column or the function (production may have drifted).
do $$
declare
  leftovers text;
begin
  if to_regprocedure('public.can_access_department(uuid)') is null then
    raise exception 'can_access_department(uuid) missing: apply department_access_simple.sql first';
  end if;

  select string_agg(x, ', ') into leftovers from (
    select 'function ' || p.proname as x
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'auth')
       and p.prosrc ~ '(current_department_id|active_department_id)'
       and p.proname not in ('current_department_id', 'purge_costumer')
    union all
    select 'policy ' || tablename || '.' || policyname
      from pg_policies
     where coalesce(qual, '') || coalesce(with_check, '') ~ '(current_department_id|active_department_id)'
       and not (tablename = 'user_profiles' and policyname = 'user_profiles_update_own_department')
    union all
    select 'view ' || viewname
      from pg_views
     where schemaname = 'public'
       and definition ~ '(current_department_id|active_department_id)'
  ) s;

  if leftovers is not null then
    raise exception 'Still referenced by: %', leftovers;
  end if;
end $$;

-- 2. The self-update policy whose only purpose was active_department_id.
drop policy if exists user_profiles_update_own_department on public.user_profiles;

-- 3. purge_costumer without active_department_id (otherwise identical).
create or replace function public.purge_costumer(target_costumer_id uuid)
 returns table(purged_user_id uuid)
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  affected_department_ids uuid[];
  affected_vehicle_ids uuid[];
  affected_user_ids uuid[];
begin
  select coalesce(array_agg(department_id), array[]::uuid[]) into affected_department_ids
  from public.departments where costumer_id = target_costumer_id;

  -- Sysadms are never purged: their costumer_id/department_id is at most a
  -- leftover scope pointer, so it is reset to "Alle" instead.
  update public.user_profiles
  set costumer_id = null, department_id = null
  where role = 'sysadm'
    and (costumer_id = target_costumer_id
         or department_id = any(affected_department_ids));

  select coalesce(array_agg(vehicle_id), array[]::uuid[]) into affected_vehicle_ids
  from public.vehicle_profiles where costumer_id = target_costumer_id;

  select coalesce(array_agg(user_id), array[]::uuid[]) into affected_user_ids
  from public.user_profiles where costumer_id = target_costumer_id and role <> 'sysadm';

  delete from public.bookings
  where department_id = any(affected_department_ids)
     or user_id = any(affected_user_ids)
     or vehicle_id = any(affected_vehicle_ids);

  delete from public.vehicle_signals_latest
  where vehicle_id = any(affected_vehicle_ids);

  delete from public.vehicle_departments
  where vehicle_id = any(affected_vehicle_ids)
     or department_id = any(affected_department_ids);

  delete from public.vehicle_profiles
  where costumer_id = target_costumer_id;

  delete from public.user_departments
  where user_id = any(affected_user_ids)
     or department_id = any(affected_department_ids);

  delete from public.user_settings
  where user_id = any(affected_user_ids);

  delete from public.department_settings
  where department_id = any(affected_department_ids);

  delete from public.user_profiles
  where user_id = any(affected_user_ids);

  delete from public.departments
  where costumer_id = target_costumer_id;

  delete from public.costumers
  where costumer_id = target_costumer_id;

  return query select unnest(affected_user_ids);
end;
$function$;

-- 4. The column (drops its FK user_profiles_active_department_id_fkey and
--    its column-level grants with it).
alter table public.user_profiles drop column if exists active_department_id;

-- 5. The function. No `cascade`: if something still depends on it, fail.
drop function if exists public.current_department_id();

commit;
