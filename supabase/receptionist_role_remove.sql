-- Undo receptionist_role_add.sql (2026-12-08): puts the role constraint, the
-- bookings policies and the booking_guests policy back EXACTLY as they were
-- on staging before the experiment, and drops the two helper functions.
--
-- Step 0 must succeed first: no user may still have role 'receptionist', or
-- the constraint in step 1 fails. The query below refuses to continue while
-- any exist — delete those test accounts (or change their role) in the app
-- first. Drop-in bookings they created are ordinary bookings and stay.
--
-- Safe to re-run.

-- 0. Guard -----------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.user_profiles where role = 'receptionist') then
    raise exception 'Der findes stadig brugere med rollen receptionist — slet dem eller skift deres rolle først.';
  end if;
end $$;

-- 1. Role constraint -------------------------------------------------------
alter table public.user_profiles drop constraint if exists user_profiles_role_check;
alter table public.user_profiles
  add constraint user_profiles_role_check
  check (role = any (array['user'::text, 'admin'::text, 'sysadm'::text]));

-- 2. bookings policies (pre-experiment definitions) -------------------------
drop policy if exists "bookings_insert_own_department" on public.bookings;
create policy "bookings_insert_own_department" on public.bookings
  for insert
  to authenticated
  with check (
    public.is_sysadm()
    or (
      department_id = public.current_department_id()
      and exists (
        select 1 from public.vehicle_departments vd
        where vd.vehicle_id = bookings.vehicle_id and vd.department_id = bookings.department_id
      )
      and (
        public.is_admin()
        or (
          user_id = auth.uid()
          and public.is_setting_tilladt('Tillad_ny_reservation', user_id, department_id)
          and (
            "end" is not null
            or public.is_setting_tilladt('Tillad_reservation_uden_sluttidspunkt', user_id, department_id)
          )
        )
      )
    )
  );

drop policy if exists "bookings_update_own_or_department_admin" on public.bookings;
create policy "bookings_update_own_or_department_admin" on public.bookings
  for update
  to authenticated
  using (
    public.is_sysadm()
    or (public.is_admin() and department_id = public.current_department_id())
    or (
      user_id = auth.uid()
      and public.is_setting_tilladt('Tillad_rediger_reservation', user_id, department_id)
    )
  )
  with check (
    public.is_sysadm()
    or (
      department_id = public.current_department_id()
      and exists (
        select 1 from public.vehicle_departments vd
        where vd.vehicle_id = bookings.vehicle_id and vd.department_id = bookings.department_id
      )
      and (
        public.is_admin()
        or (
          user_id = auth.uid()
          and public.is_setting_tilladt('Tillad_rediger_reservation', user_id, department_id)
          and (
            "end" is not null
            or public.is_setting_tilladt('Tillad_reservation_uden_sluttidspunkt', user_id, department_id)
          )
        )
      )
    )
  );

drop policy if exists "bookings_delete_own_or_department_admin" on public.bookings;
create policy "bookings_delete_own_or_department_admin" on public.bookings
  for delete
  to authenticated
  using (
    public.is_sysadm()
    or (public.is_admin() and department_id = public.current_department_id())
    or (
      user_id = auth.uid()
      and public.is_setting_tilladt('Tillad_slet_reservation', user_id, department_id)
    )
  );

-- 3. booking_guests policy (pre-experiment definition) ----------------------
drop policy if exists "booking_guests_select_admin_own_costumer" on public.booking_guests;
create policy "booking_guests_select_admin_own_costumer" on public.booking_guests
  for select
  to authenticated
  using (
    public.is_sysadm()
    or (
      public.is_admin()
      and exists (
        select 1
        from public.bookings b
        join public.vehicle_profiles vp on vp.vehicle_id = b.vehicle_id
        where b.booking_id = booking_guests.booking_id
          and vp.costumer_id = public.current_costumer_id()
      )
    )
  );

-- 4. Helpers (only referenced by the policies replaced above) ---------------
drop function if exists public.is_own_department(uuid);
drop function if exists public.is_receptionist();

-- Verification: expect 0 rows.
-- select policyname from pg_policies where schemaname = 'public'
--   and (qual ilike '%receptionist%' or with_check ilike '%receptionist%' or qual ilike '%is_own_department%');
