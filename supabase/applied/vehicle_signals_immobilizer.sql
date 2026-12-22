-- Adds the startspærre (immobilizer) state to the vehicle_signals view
-- (2026-12-22), for the Startspærre icon on the Reservationsdetaljer screen
-- (src/pages/BookingDetailsPage.tsx):
--
--   immobilizer_active      true = startspærre on, false = off,
--                           null = no lock/unlock command on record
--   immobilizer_updated_at  when that command was carried out
--
-- 2hire sends no immobilizer signal of its own. The startspærre is the
-- effect of FLEETii's lock command: 2hire's "stop" (Lås) switches it on and
-- "start" (Lås op, Frigiv køretøj) switches it off, so it is on exactly when
-- the vehicle's latest 'lock'/'unlock' vehicle_signal_history row is a
-- 'lock' (confirmed by the user 2026-12-22). Clients can't read that
-- history (RLS, no select policy), so netlify/functions/_shared/
-- vehicleLock.ts's sendAndRecordLock now also writes the state as the
-- signal "immobilizer" ({"active": true|false}) into vehicle_signals_latest
-- on every confirmed command. Part 1 below seeds that row once from the
-- existing history; part 2 adds the view columns.
--
-- Commands sent outside FLEETii (e.g. 2hire's own console) are not seen.
--
-- No new table, so no new grants: CREATE OR REPLACE VIEW keeps the view's
-- existing grants, and security_invoker keeps vehicle_signals_latest's RLS.
-- A replaced view may only append columns at the end, so the old columns
-- are listed by name (in their order after
-- vehicle_signals_autonomy_meters.sql, which ran first) and the two
-- new ones come last.
--
-- Applied on staging and production 2026-12-22. Safe to run more than
-- once (the seed only replaces an older reading; CREATE OR REPLACE).

-- Part 1: seed "immobilizer" from each vehicle's latest lock/unlock command.
insert into public.vehicle_signals_latest (vehicle_id, signal_type, signal_value, signal_timestamp)
select distinct on (h.vehicle_id)
  h.vehicle_id,
  'immobilizer',
  jsonb_build_object('active', h.signal_type = 'lock'),
  h.signal_timestamp
from public.vehicle_signal_history h
join public.vehicle_profiles vp on vp.vehicle_id = h.vehicle_id
where h.signal_type in ('lock', 'unlock')
order by h.vehicle_id, h.signal_timestamp desc
on conflict (vehicle_id, signal_type) do update
  set signal_value = excluded.signal_value,
      signal_timestamp = excluded.signal_timestamp
  where excluded.signal_timestamp > vehicle_signals_latest.signal_timestamp;

-- Part 2: the view.
create or replace view public.vehicle_signals
with (security_invoker = true) as
select
  s.vehicle_id,
  s.online,
  s.online_updated_at,
  s.autonomy_percentage,
  s.autonomy_percentage_updated_at,
  s.distance_covered_meters,
  s.distance_covered_updated_at,
  s.lat,
  s.lng,
  s.position_updated_at,
  s.locked,
  s.trip_detected,
  s.trip_detected_updated_at,
  w.last_trip_start_at,
  w.last_trip_end_at,
  w.online_false_since,
  s.external_voltage,
  s.external_voltage_updated_at,
  s.autonomy_meters,
  s.autonomy_meters_updated_at,
  s.immobilizer_active,
  s.immobilizer_updated_at
from (
  select
    vsl.vehicle_id,
    bool_or((vsl.signal_value->>'online')::boolean) filter (where vsl.signal_type = 'online') as online,
    max(vsl.signal_timestamp) filter (where vsl.signal_type = 'online') as online_updated_at,
    max((vsl.signal_value->>'percentage')::numeric) filter (where vsl.signal_type = 'autonomy_percentage') as autonomy_percentage,
    max(vsl.signal_timestamp) filter (where vsl.signal_type = 'autonomy_percentage') as autonomy_percentage_updated_at,
    max((vsl.signal_value->>'meters')::numeric) filter (where vsl.signal_type = 'distance_covered') as distance_covered_meters,
    max(vsl.signal_timestamp) filter (where vsl.signal_type = 'distance_covered') as distance_covered_updated_at,
    max((vsl.signal_value->>'latitude')::double precision) filter (where vsl.signal_type = 'position') as lat,
    max((vsl.signal_value->>'longitude')::double precision) filter (where vsl.signal_type = 'position') as lng,
    max(vsl.signal_timestamp) filter (where vsl.signal_type = 'position') as position_updated_at,
    coalesce(bool_or((vsl.signal_value->>'locked')::boolean) filter (where vsl.signal_type = 'locked'), true) as locked,
    bool_or((vsl.signal_value->>'value')::boolean) filter (where vsl.signal_type = 'trip_detected') as trip_detected,
    max(vsl.signal_timestamp) filter (where vsl.signal_type = 'trip_detected') as trip_detected_updated_at,
    max((vsl.signal_value->>'voltage')::numeric) filter (where vsl.signal_type = 'external_voltage') as external_voltage,
    max(vsl.signal_timestamp) filter (where vsl.signal_type = 'external_voltage') as external_voltage_updated_at,
    max((vsl.signal_value->>'meters')::numeric) filter (where vsl.signal_type = 'autonomy_meters') as autonomy_meters,
    max(vsl.signal_timestamp) filter (where vsl.signal_type = 'autonomy_meters') as autonomy_meters_updated_at,
    bool_or((vsl.signal_value->>'active')::boolean) filter (where vsl.signal_type = 'immobilizer') as immobilizer_active,
    max(vsl.signal_timestamp) filter (where vsl.signal_type = 'immobilizer') as immobilizer_updated_at
  from public.vehicle_signals_latest vsl
  group by vsl.vehicle_id
) s
left join lateral public.vehicle_trip_window(s.vehicle_id) w on true;
