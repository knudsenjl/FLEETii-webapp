-- Simple department selection, step 1 (2026-12-27): RLS asks "may the caller
-- work in department X" instead of "is X the caller's ONE current department".
--
-- Before: every policy compared a row's department with
-- current_department_id() (the Data Filter's saved active_department_id, else
-- the home department). The client had to switch that saved value before it
-- could see or write another granted department.
--
-- After: a row is reachable when its department is the caller's home
-- department or one they hold a user_departments grant for (sysadm: all).
-- Pages pick which of those departments they show; RLS is only the outer
-- fence. current_department_id() and active_department_id stay until the new
-- client is live (step 5 drops them), so the old client keeps working.
--
-- The rewrite works on the LIVE policy text (pg_policies), not on a copy of it
-- in this repo: staging and production have drifted before. Only the
-- "<col> = current_department_id()" comparisons are replaced; everything
-- else in each policy is kept exactly. Safe to run twice (the second run finds
-- nothing to change). Apply to staging, then production; then check that
-- pg_policies has no current_department_id left on either.
--
-- No new tables, so no table grants change. The new function gets execute
-- for authenticated/service_role only (anon nothing), per CLAUDE.md.

-- 1. The rule ----------------------------------------------------------------
-- The caller may work in target_department_id: sysadm always; otherwise it is
-- their home department or a granted one. Same "active profile under an active
-- costumer" guards as current_department_id()/is_admin().
create or replace function public.can_access_department(target_department_id uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select target_department_id is not null and (
    public.is_sysadm()
    or exists (
      select 1
      from public.user_profiles up
      join public.costumers c on c.costumer_id = up.costumer_id
      where up.user_id = auth.uid()
        and up.deleted_at is null
        and c.deactivated_at is null
        and (
          up.department_id = target_department_id
          or exists (
            select 1 from public.user_departments ud
            where ud.user_id = up.user_id and ud.department_id = target_department_id
          )
        )
    )
  );
$function$;

revoke all on function public.can_access_department(uuid) from public, anon;
grant execute on function public.can_access_department(uuid) to authenticated, service_role;

-- 2. Rewrite every live policy that uses current_department_id() ---------------
-- pg_policies shows each expression deparsed, e.g.
--   (department_id = current_department_id())
--   (up.department_id = current_department_id())
-- Each "<optional alias.>department_id = current_department_id()" becomes
-- "can_access_department(<optional alias.>department_id)". If anything that
-- still mentions current_department_id() is left afterwards, the whole file
-- fails and nothing changes, so no policy is half-rewritten.
do $rewrite$
declare
  p record;
  pattern constant text := '((\w+\.)?department_id) = (public\.)?current_department_id\(\)';
  new_qual text;
  new_check text;
  stmt text;
  changed int := 0;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where coalesce(qual, '') like '%current_department_id%'
       or coalesce(with_check, '') like '%current_department_id%'
  loop
    new_qual := regexp_replace(p.qual, pattern, 'can_access_department(\1)', 'g');
    new_check := regexp_replace(p.with_check, pattern, 'can_access_department(\1)', 'g');

    if coalesce(new_qual, '') like '%current_department_id%'
       or coalesce(new_check, '') like '%current_department_id%' then
      raise exception 'Policy %.%."%" uses current_department_id() in a form this file does not rewrite: using=% check=%',
        p.schemaname, p.tablename, p.policyname, p.qual, p.with_check;
    end if;

    stmt := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if new_qual is not null then
      stmt := stmt || format(' using (%s)', new_qual);
    end if;
    if new_check is not null then
      stmt := stmt || format(' with check (%s)', new_check);
    end if;

    raise notice 'Rewriting %.%."%"', p.schemaname, p.tablename, p.policyname;
    execute stmt;
    changed := changed + 1;
  end loop;

  raise notice 'Policies rewritten: %', changed;
end
$rewrite$;

-- 3. Check (run by hand afterwards; must return no rows) ----------------------
-- select schemaname, tablename, policyname from pg_policies
-- where coalesce(qual,'') || coalesce(with_check,'') like '%current_department_id%';
