// Shared helpers: write one 2hire signal reading into both
// vehicle_signal_history (append-only) and vehicle_signals_latest (via
// upsert_vehicle_signal_if_newer, timestamp-guarded).
//
// - recordSignalReading: the two writes themselves, with a result instead of
//   a throw so a caller can answer each failure its own way. Used by
//   2hire-webhook.mts (live deliveries), staging-signal-forward.mts (the same
//   deliveries passed on from production to staging's mirror customers,
//   2026-12-28) and persistVehicleSignal below.
// - persistVehicleSignal: for signals fetched directly via twoHireClient.ts's
//   fetchGenericVehicleSignal/fetchSpecificVehicleSignal (e.g. right after
//   2hire-register-vehicle.mts registers a new vehicle, to seed current
//   state before any webhook delivery has happened for it). Always applies
//   the reading to current state, generic or specific: the function is
//   signal-name-agnostic (see upsert_vehicle_signal_if_newer_generic.sql),
//   so there's no technical reason to withhold a specific signal like
//   trip_detected here, even though the webhook itself still does (a
//   deliberate, narrower choice made there, not a hard constraint).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TwoHireSignalReading } from "./twoHireClient.js";

/** One signal reading, as both writes need it. */
export type SignalReadingToRecord = {
  vehicleId: string;
  signal: string;
  /** ISO string (UTC) */
  timestampIso: string;
  data: unknown;
  /** Also update "current state" (vehicle_signals_latest); false = history row only. */
  applyCurrent: boolean;
};

/** What recordSignalReading did. `applied` is false for a stale/out-of-order reading or one with applyCurrent false. */
export type RecordSignalResult =
  | { ok: true; applied: boolean }
  | { ok: false; unknownVehicle: boolean; message: string };

/**
 * Writes the history row (duplicates ignored), then, if asked, current state.
 * `unknownVehicle` is true when the vehicle isn't in vehicle_profiles
 * (foreign-key violation on the history row): retrying can never fix that.
 */
export async function recordSignalReading(admin: SupabaseClient, reading: SignalReadingToRecord): Promise<RecordSignalResult> {
  // History row first, unconditionally, so a failure on the "current state"
  // write below can never leave a signal with no history trace at all.
  // Upsert-ignore rather than a plain insert: 2hire sends every real reading
  // TWICE with the same signal_timestamp (confirmed 2026-09-10/11), a
  // backfill may be re-run, and a forwarded reading may already have come
  // in through staging's per-minute pull. The unique key (vehicle_id,
  // signal_type, signal_timestamp) from vehicle_signal_history_delivery_unique.sql
  // is what makes this dedupe.
  const { error: historyError } = await admin.from("vehicle_signal_history").upsert(
    {
      vehicle_id: reading.vehicleId,
      signal_type: reading.signal,
      signal_value: reading.data,
      signal_timestamp: reading.timestampIso,
    },
    { onConflict: "vehicle_id,signal_type,signal_timestamp", ignoreDuplicates: true },
  );
  if (historyError) {
    return { ok: false, unknownVehicle: historyError.code === "23503", message: `vehicle_signal_history (${reading.signal}): ${historyError.message}` };
  }
  if (!reading.applyCurrent) return { ok: true, applied: false };

  // upsert_vehicle_signal_if_newer (vehicle_signals_upsert_if_newer_function.sql)
  // is both the column mapping and the guard against a stale, out-of-order
  // delivery overwriting a fresher one. It returns whether it applied.
  const { data, error: rpcError } = await admin.rpc("upsert_vehicle_signal_if_newer", {
    p_vehicle_id: reading.vehicleId,
    p_signal: reading.signal,
    p_timestamp: reading.timestampIso,
    p_data: reading.data,
  });
  if (rpcError) return { ok: false, unknownVehicle: false, message: `upsert_vehicle_signal_if_newer (${reading.signal}): ${rpcError.message}` };
  return { ok: true, applied: Boolean(data) };
}

/** Stores a reading fetched straight from 2hire (see the top of this file); throws on any failure. */
export async function persistVehicleSignal(
  admin: SupabaseClient,
  vehicleId: string,
  signal: string,
  reading: TwoHireSignalReading,
): Promise<void> {
  const result = await recordSignalReading(admin, {
    vehicleId,
    signal,
    timestampIso: new Date(reading.timestampMs).toISOString(),
    data: reading.data,
    applyCurrent: true,
  });
  if (!result.ok) throw new Error(result.message);
}
