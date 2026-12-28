-- vehicle_plate_exists(plate): whether any vehicle in FLEETii (every costumer)
-- already has this Nummerplade, compared without spaces and case-insensitively
-- (code review 2026-12-27, L1). Used by send-vehicle-request.mts before a new
-- vehicle order is created. Before, NewVehiclePage.tsx downloaded every plate
-- RLS showed it and compared them in the browser, which was slow on a big
-- fleet and blind to other costumers' vehicles.
--
-- Only the service role may call it: it answers about every costumer's
-- vehicles, which a logged-in user must not be able to probe.
-- Apply on staging and production; idempotent.

create or replace function public.vehicle_plate_exists(plate text)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.vehicle_profiles
    where number_plate is not null
      and upper(regexp_replace(number_plate, '\s+', '', 'g')) = upper(regexp_replace(plate, '\s+', '', 'g'))
  );
$$;

revoke all on function public.vehicle_plate_exists(text) from public, anon, authenticated;
grant execute on function public.vehicle_plate_exists(text) to service_role;
