-- permission_holes_fix.sql
--
-- Closes the database permission holes found in the code review of
-- 2026-12-27 (doc/code-review-2026-12-27.md):
--   H2  a user could delete/rename the Tillad_* limits an admin set on them
--   H3  an admin could attach another customer's vehicle to their department
--   H5  anon/authenticated table grants far wider than CLAUDE.md allows
--   M4  admins could hard-delete user_profiles rows through the API
--   M5  admins could move a vehicle into another customer (costumer_id) or
--       change its vehicle_id/created_at
--   M6  can_access_department() accepted a grant to another customer's
--       department
--   L5  an admin could create/move a booking onto a user of another customer
--
-- Requires department_access_simple.sql (can_access_department()) first.
-- Safe to re-run. Works with both the old client (main) and the redesign
-- client: user_profiles.active_department_id's column UPDATE grant and its
-- policy are left alone here (drop_active_department.sql removes them).
--
-- Grants kept for `authenticated` are exactly what the client uses
-- (checked against every supabase.from(...) call in src/ on 2026-12-27):
--   bookings S I U D · booking_guests (column SELECT, untouched)
--   costumer_orders S I U D · costumers (column SELECT) I U
--   department_settings S I U D · departments S I U D
--   user_departments S I U D · user_profiles S (+ active_department_id UPDATE)
--   user_settings S I U D · vehicle_departments S I D
--   vehicle_profiles S + UPDATE on every column but vehicle_id/created_at
--   vehicle_signals (view) S · vehicle_signals_latest S · vehicle_signal_history S
--     (read by the security_invoker vehicle_signals view)
-- Everything else: nothing. `anon`: nothing at all.
--
-- After applying, on each environment:
--   * diff information_schema.role_table_grants (anon/authenticated, schema
--     public) against the other environment;
--   * log in as admin and as user on that site and check: booking create/
--     edit/delete, vehicle edit + Bloker/Frigiv, settings save, user grants.

begin;

-- ── H5: grants ─────────────────────────────────────────────────────────────

-- anon gets nothing on any table/view in public (also removes its column grants).
revoke all on all tables in schema public from anon;

-- Never needed by any API client; TRUNCATE even bypasses RLS.
revoke truncate, references, trigger on all tables in schema public from authenticated;

-- Tables/views the client never writes.
revoke insert, update, delete on public.vehicle_signals_latest  from authenticated;
revoke insert, update, delete on public.vehicle_signal_history  from authenticated;
revoke insert, update, delete on public.vehicle_signals         from authenticated;
revoke all on public.costumer_purge_log from authenticated;
revoke all on public.signal_list        from authenticated;  -- manual SQL-editor helper only

-- Unused commands on otherwise-used tables (functions do these with service_role).
revoke delete on public.costumers           from authenticated;
revoke update on public.vehicle_departments from authenticated;
revoke insert, delete on public.vehicle_profiles from authenticated;

-- M5 (columns): vehicle_id and created_at are never edited by the client.
revoke update on public.vehicle_profiles from authenticated;
grant update (iot_id, number_plate, brand, model, model_year, costumer_id, department_id,
              vehicle_ident, drivmiddel, parking, blocked_at, twohire_profile)
  on public.vehicle_profiles to authenticated;

-- New tables in public start with no anon/authenticated access (CLAUDE.md:
-- every create-table file grants explicitly).
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;

-- ── M4: no hard delete of user profiles from the client ───────────────────
-- delete-user.mts soft-deletes + bans with the service role; the client never deletes.
drop policy if exists user_profiles_delete_admin_own_department on public.user_profiles;
revoke delete on public.user_profiles from authenticated;

-- ── H2: a user can't touch the Tillad_* limit rows on themselves ──────────
-- Own-row part now excludes the four permission names; the admin part is unchanged.
drop policy if exists user_settings_insert_own_or_admin on public.user_settings;
create policy user_settings_insert_own_or_admin on public.user_settings
  for insert to authenticated
  with check (
    (user_id = auth.uid() and name <> all (array['Tillad_ny_reservation','Tillad_rediger_reservation','Tillad_slet_reservation','Tillad_reservation_uden_sluttidspunkt']))
    or (name = any (array['Tillad_ny_reservation','Tillad_rediger_reservation','Tillad_slet_reservation','Tillad_reservation_uden_sluttidspunkt'])
        and is_admin()
        and exists (select 1 from public.user_profiles up
                    where up.user_id = user_settings.user_id and can_access_department(up.department_id)))
  );

drop policy if exists user_settings_update_own_or_admin on public.user_settings;
create policy user_settings_update_own_or_admin on public.user_settings
  for update to authenticated
  using (
    (user_id = auth.uid() and name <> all (array['Tillad_ny_reservation','Tillad_rediger_reservation','Tillad_slet_reservation','Tillad_reservation_uden_sluttidspunkt']))
    or (name = any (array['Tillad_ny_reservation','Tillad_rediger_reservation','Tillad_slet_reservation','Tillad_reservation_uden_sluttidspunkt'])
        and is_admin()
        and exists (select 1 from public.user_profiles up
                    where up.user_id = user_settings.user_id and can_access_department(up.department_id)))
  )
  with check (
    (user_id = auth.uid() and name <> all (array['Tillad_ny_reservation','Tillad_rediger_reservation','Tillad_slet_reservation','Tillad_reservation_uden_sluttidspunkt']))
    or (name = any (array['Tillad_ny_reservation','Tillad_rediger_reservation','Tillad_slet_reservation','Tillad_reservation_uden_sluttidspunkt'])
        and is_admin()
        and exists (select 1 from public.user_profiles up
                    where up.user_id = user_settings.user_id and can_access_department(up.department_id)))
  );

drop policy if exists user_settings_delete_own_or_admin on public.user_settings;
create policy user_settings_delete_own_or_admin on public.user_settings
  for delete to authenticated
  using (
    (user_id = auth.uid() and name <> all (array['Tillad_ny_reservation','Tillad_rediger_reservation','Tillad_slet_reservation','Tillad_reservation_uden_sluttidspunkt']))
    or (name = any (array['Tillad_ny_reservation','Tillad_rediger_reservation','Tillad_slet_reservation','Tillad_reservation_uden_sluttidspunkt'])
        and is_admin()
        and exists (select 1 from public.user_profiles up
                    where up.user_id = user_settings.user_id and can_access_department(up.department_id)))
  );

-- ── H3: vehicle ↔ department must be the same customer ────────────────────
drop policy if exists vehicle_departments_insert_admin_own_costumer on public.vehicle_departments;
create policy vehicle_departments_insert_admin_own_costumer on public.vehicle_departments
  for insert to authenticated
  with check (
    is_sysadm()
    or (is_admin()
        and exists (select 1 from public.departments d
                    where d.department_id = vehicle_departments.department_id
                      and d.costumer_id = current_costumer_id())
        and exists (select 1 from public.vehicle_profiles vp
                    where vp.vehicle_id = vehicle_departments.vehicle_id
                      and vp.costumer_id = current_costumer_id()))
  );

-- Backstop for every writer (sysadm, service role, imports): a vehicle that
-- already has a customer can only be linked to that customer's departments.
create or replace function public.enforce_vehicle_department_same_costumer()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if exists (
    select 1
    from public.vehicle_profiles vp
    join public.departments d on d.department_id = new.department_id
    where vp.vehicle_id = new.vehicle_id
      and vp.costumer_id is not null
      and d.costumer_id is distinct from vp.costumer_id
  ) then
    raise exception 'Køretøjet tilhører en anden kunde end afdelingen.';
  end if;
  return new;
end;
$function$;
revoke all on function public.enforce_vehicle_department_same_costumer() from public, anon, authenticated;

drop trigger if exists vehicle_departments_same_costumer on public.vehicle_departments;
create trigger vehicle_departments_same_costumer
  before insert or update on public.vehicle_departments
  for each row execute function public.enforce_vehicle_department_same_costumer();

-- ── M5: an admin can't move a vehicle out of their own customer ───────────
drop policy if exists vehicle_profiles_update_admin_own_department on public.vehicle_profiles;
create policy vehicle_profiles_update_admin_own_department on public.vehicle_profiles
  for update to authenticated
  using (
    is_sysadm()
    or (is_admin()
        and exists (select 1 from public.vehicle_departments vd
                    where vd.vehicle_id = vehicle_profiles.vehicle_id
                      and can_access_department(vd.department_id)))
  )
  with check (
    is_sysadm()
    or (is_admin()
        and costumer_id = current_costumer_id()
        and (department_id is null
             or exists (select 1 from public.departments d
                        where d.department_id = vehicle_profiles.department_id
                          and d.costumer_id = current_costumer_id()))
        and exists (select 1 from public.vehicle_departments vd
                    where vd.vehicle_id = vehicle_profiles.vehicle_id
                      and can_access_department(vd.department_id)))
  );

-- ── M6: a grant only counts for a department of the user's own customer ───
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
            select 1
            from public.user_departments ud
            join public.departments d on d.department_id = ud.department_id
            where ud.user_id = up.user_id
              and ud.department_id = target_department_id
              and d.costumer_id = up.costumer_id
          )
        )
    )
  );
$function$;

-- ── L5: an admin's booking must be for a user of their own customer ───────
drop policy if exists bookings_insert_own_department on public.bookings;
create policy bookings_insert_own_department on public.bookings
  for insert to authenticated
  with check (
    is_sysadm()
    or (can_access_department(department_id)
        and exists (select 1 from public.vehicle_departments vd
                    where vd.vehicle_id = bookings.vehicle_id and vd.department_id = bookings.department_id)
        and ((is_admin()
              and (user_id is null
                   or exists (select 1 from public.user_profiles up
                              where up.user_id = bookings.user_id and up.costumer_id = current_costumer_id())))
             or (is_receptionist() and is_guest and user_id is null and "end" is not null)
             or (user_id = auth.uid() and not is_receptionist()
                 and is_setting_tilladt('Tillad_ny_reservation', user_id, department_id)
                 and ("end" is not null or is_setting_tilladt('Tillad_reservation_uden_sluttidspunkt', user_id, department_id)))))
  );

drop policy if exists bookings_update_own_or_department_admin on public.bookings;
create policy bookings_update_own_or_department_admin on public.bookings
  for update to authenticated
  using (
    is_sysadm()
    or (is_admin() and can_access_department(department_id))
    or (is_receptionist() and is_guest and can_access_department(department_id))
    or (user_id = auth.uid() and is_setting_tilladt('Tillad_rediger_reservation', user_id, department_id))
  )
  with check (
    is_sysadm()
    or (can_access_department(department_id)
        and exists (select 1 from public.vehicle_departments vd
                    where vd.vehicle_id = bookings.vehicle_id and vd.department_id = bookings.department_id)
        and ((is_admin()
              and (user_id is null
                   or exists (select 1 from public.user_profiles up
                              where up.user_id = bookings.user_id and up.costumer_id = current_costumer_id())))
             or (is_receptionist() and is_guest and user_id is null and "end" is not null)
             or (user_id = auth.uid() and not is_receptionist()
                 and is_setting_tilladt('Tillad_rediger_reservation', user_id, department_id)
                 and ("end" is not null or is_setting_tilladt('Tillad_reservation_uden_sluttidspunkt', user_id, department_id)))))
  );

commit;
