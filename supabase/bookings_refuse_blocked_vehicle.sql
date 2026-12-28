-- bookings_refuse_blocked_vehicle.sql
--
-- Code review 2026-12-27, H4: a vehicle blocked with "Bloker køretøj"
-- (vehicle_profiles.blocked_at, startspærre on) could still be booked.
-- This trigger refuses, for every writer (client, Functions, sysadm):
--   * a new booking on a blocked vehicle;
--   * moving an existing booking ONTO a blocked vehicle.
-- Editing a booking that is already on the vehicle (times, Afslut via
-- finish-booking.mts) stays allowed, so staff can still shorten or end it.
--
-- The staging refresh copies rows with session_replication_role = replica,
-- which skips this trigger, so production's bookings still copy unchanged.
--
-- Safe to re-run. Apply on staging, then production.

create or replace function public.refuse_booking_on_blocked_vehicle()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if (tg_op = 'INSERT' or new.vehicle_id is distinct from old.vehicle_id)
     and exists (select 1 from public.vehicle_profiles vp
                 where vp.vehicle_id = new.vehicle_id and vp.blocked_at is not null) then
    raise exception 'Køretøjet er blokeret og kan ikke reserveres.'
      using errcode = 'P0001', hint = 'vehicle_blocked';
  end if;
  return new;
end;
$function$;
revoke all on function public.refuse_booking_on_blocked_vehicle() from public, anon, authenticated;

drop trigger if exists bookings_refuse_blocked_vehicle on public.bookings;
create trigger bookings_refuse_blocked_vehicle
  before insert or update of vehicle_id on public.bookings
  for each row execute function public.refuse_booking_on_blocked_vehicle();
