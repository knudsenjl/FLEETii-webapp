-- Adds the remaining range to the vehicle_signals view (2026-12-22), for the
-- "Rækkevidde" tile on the Reservationsdetaljer screen
-- (src/pages/BookingDetailsPage.tsx):
--
--   autonomy_meters             remaining range in meters, e.g. 173685
--   autonomy_meters_updated_at  when 2hire reported it
--
-- The reading is 2hire's GENERIC signal "autonomy_meters" (GET
-- /api/v1/vehicle/{id}/signal/generic/autonomy_meters), whose data is
-- {"meters": 173685} (checked in production's vehicle_signals_latest). It is
-- a generic signal, so the webhook's "vehicle:*:generic:*" subscription
-- already delivers it and vehicle_signals_latest already holds it: no
-- function or subscription change is needed, only these view columns.
--
-- No new table, so no new grants: CREATE OR REPLACE VIEW keeps the view's
-- existing grants, and security_invoker keeps vehicle_signals_latest's RLS.
-- A replaced view may only append columns at the end, so the old columns
-- are listed by name (in their order after
-- vehicle_signals_external_voltage.sql, which ran first) and the two
-- new ones come last.
--
-- Applied on staging and production 2026-12-22. Safe to run more than
-- once (CREATE OR REPLACE).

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
  s.autonomy_meters_updated_at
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
    max(vsl.signal_timestamp) filter (where vsl.signal_type = 'autonomy_meters') as autonomy_meters_updated_at
  from public.vehicle_signals_latest vsl
  group by vsl.vehicle_id
) s
left join lateral public.vehicle_trip_window(s.vehicle_id) w on true;
