-- Receptionist role (2026-12-08, EXPERIMENT — undo with receptionist_role_remove.sql).
--
-- A new user_profiles.role value 'receptionist': a front-desk account that may
-- ONLY make and manage drop-in reservations (bookings for walk-in guests with
-- no FLEETii account, see bookings_drop_in_guests.sql). User decisions
-- 2026-12-08:
--   * may create, edit and cancel drop-in bookings, resend/revoke the guest
--     link, and lock/unlock on the guest's behalf (the last three go through
--     Netlify Functions, not RLS);
--   * guest personal data only for their own department(s): the home
--     department plus every department granted in user_departments;
--   * created by the costumer's admins, plus sysadm.
--
-- Everything here is ADDITIVE for the existing roles: is_admin()/is_sysadm()
-- match their role exactly, so a receptionist gets none of the admin rights,
-- and every existing admin/user/sysadm condition below is unchanged. The one
-- tightening (`and not public.is_receptionist()` on the "own booking" branch)
-- only affects receptionists: without it a receptionist could book a vehicle
-- for THEMSELVES through the ordinary /reservation flow when the department's
-- Tillad_ny_reservation is on.
--
-- Run in the Supabase SQL editor, staging first. Safe to re-run. No new
-- tables, so no new grants are needed.

-- 1. Allow the role value --------------------------------------------------
alter table public.user_profiles drop constraint if exists user_profiles_role_check;
alter table public.user_profiles
  add constraint user_profiles_role_check
  check (role = any (array['user'::text, 'admin'::text, 'sysadm'::text, 'receptionist'::text]));

-- 2. Helpers ---------------------------------------------------------------
-- Same shape as is_admin(): active (not archived) profile under an active
-- costumer.
create or replace function public.is_receptionist()
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
    from public.user_profiles up
    join public.costumers c on c.costumer_id = up.costumer_id
    where up.user_id = auth.uid()
      and up.role = 'receptionist'
      and up.deleted_at is null
      and c.deactivated_at is null
  );
$function$;

-- "One of the caller's own departments": their home department or one they
-- hold a user_departments grant for — the same set the Data Filter offers.
create or replace function public.is_own_department(target_department_id uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select exists (
    select 1 from public.user_profiles up
    where up.user_id = auth.uid() and up.deleted_at is null
      and up.department_id = target_department_id
  ) or exists (
    select 1 from public.user_departments ud
    where ud.user_id = auth.uid() and ud.department_id = target_department_id
  );
$function$;

revoke all on function public.is_receptionist() from public, anon;
revoke all on function public.is_own_department(uuid) from public, anon;
grant execute on function public.is_receptionist() to authenticated, service_role;
grant execute on function public.is_own_department(uuid) to authenticated, service_role;

-- 3. bookings: receptionist branches + exclusion from "own booking" ---------
-- Each policy below is the live staging definition of 2026-12-08 with only the
-- receptionist parts added (marked "receptionist").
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
        -- receptionist: only a drop-in booking, always with a Slut
        or (public.is_receptionist() and is_guest and user_id is null and "end" is not null)
        or (
          user_id = auth.uid()
          and not public.is_receptionist()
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
    -- receptionist: drop-in bookings in the department they are working in
    or (public.is_receptionist() and is_guest and department_id = public.current_department_id())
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
        -- receptionist: it must stay a drop-in booking with a Slut
        or (public.is_receptionist() and is_guest and user_id is null and "end" is not null)
        or (
          user_id = auth.uid()
          and not public.is_receptionist()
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
    -- receptionist: drop-in bookings in the department they are working in
    or (public.is_receptionist() and is_guest and department_id = public.current_department_id())
    or (
      user_id = auth.uid()
      and public.is_setting_tilladt('Tillad_slet_reservation', user_id, department_id)
    )
  );

-- 4. booking_guests: receptionists see guests of their own department(s) ----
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
    -- receptionist
    or (
      public.is_receptionist()
      and exists (
        select 1 from public.bookings b
        where b.booking_id = booking_guests.booking_id
          and public.is_own_department(b.department_id)
      )
    )
  );

-- ---------------------------------------------------------------------------
-- Verification (after applying):
-- a) select pg_get_constraintdef(oid) from pg_constraint where conname = 'user_profiles_role_check';
-- b) select policyname, cmd from pg_policies where schemaname = 'public'
--      and tablename in ('bookings', 'booking_guests') and (qual ilike '%is_receptionist%' or with_check ilike '%is_receptionist%');
--    -- expect 4 rows: bookings insert/update/delete + booking_guests select
-- c) Existing roles unchanged: run the app as admin@alpha.dk and user@alpha.dk
--    (book, edit, delete) — or compare pg_policies before/after.
