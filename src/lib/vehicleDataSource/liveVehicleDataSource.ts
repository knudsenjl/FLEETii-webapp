import { supabase } from "../supabase";
import { fetchAllPages } from "../bookingWindows";
import type { Vehicle2Hire, VehicleDataSource, VehicleGPS2Hire } from "./types";
import { utcToDanishParts } from "../time";

// getVehicles() reads vehicle_profiles (+ vehicle_signals for the live
// fields, + vehicle_departments for department scoping — see
// vehicle_departments_table.sql), kept up to date by admin-driven seed/
// maintenance SQL today (see supabase/applied/seed_vehicle_profiles.sql) and,
// for signals, by netlify/functions/2hire-webhook.mts. Vehicle2Hire mirrors
// 2hire's raw wire format (every field a string) so every existing page/
// helper (bookings.ts, VehiclesPage, VehicleDetailsPage, ...) keeps working
// unchanged regardless of which VehicleDataSource is active — this file just
// reformats the DB's typed columns (boolean/numeric/timestamptz) back into
// that string shape. departmentIds is the one exception (a uuid[], not part
// of 2hire's real format) — see types.ts.
//
// getGpsPositions() reads the `vehicle_signals` table directly (see
// supabase/vehicle_signals_table.sql for the RLS policy that allows this
// direct, authenticated browser read).

/** Raw shape of a row selected from vehicle_profiles. */
type VehicleProfileRow = {
  vehicle_id: string;
  number_plate: string | null;
  /** Company-wide "Køretøj-ID" identifier — takes precedence over number_plate for display wherever the app shows a vehicle's identifier (see toVehicle2Hire's plate computation below). Null/empty for most vehicles today; falls back to number_plate. */
  vehicle_ident: string | null;
  iot_id: string | null;
  brand: string | null;
  model: string | null;
  model_year: string | null;
};

/** Raw shape of a row selected from vehicle_departments. */
type VehicleDepartmentRow = {
  vehicle_id: string;
  department_id: string;
};

/** Raw shape of the vehicle_signals columns needed to fill out Vehicle2Hire. */
type VehicleSignalRow = {
  vehicle_id: string;
  online: boolean | null;
  online_updated_at: string | null;
  autonomy_percentage: number | null;
  autonomy_percentage_updated_at: string | null;
  distance_covered_meters: number | null;
  distance_covered_updated_at: string | null;
  trip_detected: boolean | null;
  trip_detected_updated_at: string | null;
  last_trip_start_at: string | null;
  last_trip_end_at: string | null;
  online_false_since: string | null;
  external_voltage: number | null;
  external_voltage_updated_at: string | null;
  autonomy_meters: number | null;
  autonomy_meters_updated_at: string | null;
  immobilizer_active: boolean | null;
  immobilizer_updated_at: string | null;
};

/** Formats a timestamptz value as Danish-time "DD/MM/YYYY HH.MM" (2hire's wire format), or "" if null — Danish explicitly, not the browser's own timezone (see lib/time.ts). */
function formatSignalTimestamp(iso: string | null): string {
  if (!iso) return "";
  const { date, time } = utcToDanishParts(iso);
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year} ${time.replace(":", ".")}`;
}

/** Formats a raw meter count as "N,NNN km" (2hire's wire format), or "" if null. */
function formatDistanceMeters(meters: number | null): string {
  if (meters === null) return "";
  return `${Math.round(meters / 1000).toLocaleString("en-US")} km`;
}

/** Formats a raw percentage as "NN%" (2hire's wire format), or "" if null. Rounded — 2hire's real API has been observed to occasionally report a fractional percentage (e.g. battery level), which would otherwise render with a "." decimal point (JS's own Number->string convention) rather than the "," a Danish reader expects; rounding to a whole number sidesteps that separator question entirely, matching how a fuel/battery gauge is normally shown anyway. */
function formatPercentage(percentage: number | null): string {
  return percentage === null ? "" : `${Math.round(percentage)}%`;
}

/** Formats a range in meters as Danish whole km ("174 km", "1.205 km"), or "" if null. */
export function formatRangeKm(meters: number | null): string {
  return meters === null ? "" : `${Math.round(meters / 1000).toLocaleString("da-DK")} km`;
}

/** Formats a voltage as Danish "12,5 V" (one decimal, comma separator), or "" if null. */
export function formatVoltage(volts: number | null): string {
  return volts === null ? "" : `${volts.toFixed(1).replace(".", ",")} V`;
}

/**
 * Maps one vehicle_profiles row (plus its matching vehicle_signals row, if
 * any, and its vehicle_departments department_ids) onto the Vehicle2Hire
 * wire shape. tags is always "" now (this DB-backed adapter has no real
 * 2hire tag data — see types.ts's departmentIds comment for the local
 * department relation that used to be repurposed onto this field). The
 * warning fields aren't tracked by any table today, so they're always
 * empty — no page currently reads
 * them (confirmed before writing this).
 */
function toVehicle2Hire(
  profile: VehicleProfileRow,
  signal: VehicleSignalRow | undefined,
  departmentIds: string[],
): Vehicle2Hire {
  return {
    // "Køretøj-ID" wherever this is displayed — vehicle_ident when set,
    // otherwise number_plate (Nummerplade) as a fallback. See
    // vehicle_profiles_add_vehicle_ident.sql.
    plate: profile.vehicle_ident?.trim() ? profile.vehicle_ident.trim() : (profile.number_plate ?? ""),
    vehicleId: profile.vehicle_id,
    connectivityProvider: "",
    iotIdentifier: profile.iot_id ?? "",
    tags: "",
    departmentIds,
    brand: profile.brand ?? "",
    model: profile.model ?? "",
    version: profile.model_year ?? "",
    autonomyPercentage: formatPercentage(signal?.autonomy_percentage ?? null),
    autonomyPercentageUpdatedAt: formatSignalTimestamp(signal?.autonomy_percentage_updated_at ?? null),
    autonomyPercentageUpdatedAtIso: signal?.autonomy_percentage_updated_at ?? null,
    distanceCovered: formatDistanceMeters(signal?.distance_covered_meters ?? null),
    distanceCoveredUpdatedAt: formatSignalTimestamp(signal?.distance_covered_updated_at ?? null),
    distanceCoveredUpdatedAtIso: signal?.distance_covered_updated_at ?? null,
    online: signal?.online === true ? "TRUE" : "FALSE",
    onlineUpdatedAt: formatSignalTimestamp(signal?.online_updated_at ?? null),
    onlineUpdatedAtIso: signal?.online_updated_at ?? null,
    tripDetected: signal?.trip_detected === true ? "TRUE" : "FALSE",
    tripDetectedUpdatedAt: formatSignalTimestamp(signal?.trip_detected_updated_at ?? null),
    tripDetectedUpdatedAtIso: signal?.trip_detected_updated_at ?? null,
    lastTripStartIso: signal?.last_trip_start_at ?? null,
    lastTripEndIso: signal?.last_trip_end_at ?? null,
    onlineFalseSinceIso: signal?.online_false_since ?? null,
    immobilizerActive: signal?.immobilizer_active ?? null,
    immobilizerUpdatedAtIso: signal?.immobilizer_updated_at ?? null,
    autonomyRange: formatRangeKm(signal?.autonomy_meters ?? null),
    autonomyRangeUpdatedAtIso: signal?.autonomy_meters_updated_at ?? null,
    externalVoltage: formatVoltage(signal?.external_voltage ?? null),
    externalVoltageVolts: signal?.external_voltage ?? null,
    externalVoltageUpdatedAtIso: signal?.external_voltage_updated_at ?? null,
    brakingSystemWarning: "",
    brakingSystemWarningUpdatedAt: "",
    drivingRelatedFailureWarning: "",
    drivingRelatedFailureWarningUpdatedAt: "",
    emissionWarning: "",
    emissionWarningUpdatedAt: "",
    engineCoolantWarning: "",
    engineCoolantWarningUpdatedAt: "",
    engineOilWarning: "",
    engineOilWarningUpdatedAt: "",
    engineWarning: "",
    engineWarningUpdatedAt: "",
    evWarning: "",
    evWarningUpdatedAt: "",
    serviceWarning: "",
    serviceWarningUpdatedAt: "",
    tirePressureWarning: "",
    tirePressureWarningUpdatedAt: "",
    washerFluidLevelWarning: "",
    washerFluidLevelWarningUpdatedAt: "",
  };
}

/** Runs a paged read (fetchAllPages), turning its failure into `label`'s Danish error. */
async function readAll<T>(label: string, fetchPage: Parameters<typeof fetchAllPages<T>>[0]): Promise<T[]> {
  try {
    return await fetchAllPages(fetchPage);
  } catch (error) {
    throw new Error(`Kunne ikke hente ${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const SIGNAL_COLUMNS =
  "vehicle_id, online, online_updated_at, autonomy_percentage, autonomy_percentage_updated_at, distance_covered_meters, distance_covered_updated_at, trip_detected, trip_detected_updated_at, last_trip_start_at, last_trip_end_at, online_false_since, external_voltage, external_voltage_updated_at, autonomy_meters, autonomy_meters_updated_at, immobilizer_active, immobilizer_updated_at";

/**
 * VehicleDataSource backed by the real vehicle_profiles/vehicle_signals
 * Supabase tables. Every read is ordered and paged (fetchAllPages), since
 * PostgREST silently stops at 1000 rows: a fleet past that would otherwise
 * lose vehicles, signals or department links (code review 2026-12-27, L2).
 */
export const liveVehicleDataSource: VehicleDataSource = {
  async getVehicles(): Promise<Vehicle2Hire[]> {
    const [profiles, signals, departments] = await Promise.all([
      readAll<VehicleProfileRow>("køretøjsprofiler", (from, to) =>
        supabase
          .from("vehicle_profiles")
          .select("vehicle_id, number_plate, vehicle_ident, iot_id, brand, model, model_year")
          .order("vehicle_id")
          .range(from, to)
          .returns<VehicleProfileRow[]>(),
      ),
      readAll<VehicleSignalRow>("køretøjssignaler", (from, to) =>
        supabase.from("vehicle_signals").select(SIGNAL_COLUMNS).order("vehicle_id").range(from, to).returns<VehicleSignalRow[]>(),
      ),
      readAll<VehicleDepartmentRow>("køretøjsafdelinger", (from, to) =>
        supabase
          .from("vehicle_departments")
          .select("vehicle_id, department_id")
          .order("vehicle_id")
          .order("department_id")
          .range(from, to)
          .returns<VehicleDepartmentRow[]>(),
      ),
    ]);

    const signalsByVehicleId = new Map(signals.map((s) => [s.vehicle_id, s]));
    const departmentIdsByVehicleId = new Map<string, string[]>();
    for (const row of departments) {
      const existing = departmentIdsByVehicleId.get(row.vehicle_id);
      if (existing) existing.push(row.department_id);
      else departmentIdsByVehicleId.set(row.vehicle_id, [row.department_id]);
    }

    return profiles.map((profile) =>
      toVehicle2Hire(profile, signalsByVehicleId.get(profile.vehicle_id), departmentIdsByVehicleId.get(profile.vehicle_id) ?? []),
    );
  },
  async getGpsPositions(): Promise<VehicleGPS2Hire[]> {
    type PositionRow = { vehicle_id: string; lat: number | null; lng: number | null; position_updated_at: string | null };
    const data = await readAll<PositionRow>("2hire GPS-positioner", (from, to) =>
      supabase
        .from("vehicle_signals")
        .select("vehicle_id, lat, lng, position_updated_at")
        .not("lat", "is", null)
        .not("lng", "is", null)
        .order("vehicle_id")
        .range(from, to)
        .returns<PositionRow[]>(),
    );

    return data.map((row) => ({
      vehicleId: row.vehicle_id as string,
      lat: row.lat as number,
      lng: row.lng as number,
      updatedAtIso: (row.position_updated_at as string | null) ?? null,
    }));
  },
  async getVehicle(vehicleId: string) {
    const [profileResult, signalResult, departmentsResult] = await Promise.all([
      supabase
        .from("vehicle_profiles")
        .select("vehicle_id, number_plate, vehicle_ident, iot_id, brand, model, model_year")
        .eq("vehicle_id", vehicleId)
        .maybeSingle<VehicleProfileRow>(),
      supabase
        .from("vehicle_signals")
        .select(`${SIGNAL_COLUMNS}, lat, lng, position_updated_at`)
        .eq("vehicle_id", vehicleId)
        .maybeSingle<VehicleSignalRow & { lat: number | null; lng: number | null; position_updated_at: string | null }>(),
      supabase.from("vehicle_departments").select("vehicle_id, department_id").eq("vehicle_id", vehicleId).returns<VehicleDepartmentRow[]>(),
    ]);
    if (profileResult.error) throw new Error(`Kunne ikke hente køretøjsprofil: ${profileResult.error.message}`);
    if (signalResult.error) throw new Error(`Kunne ikke hente køretøjssignaler: ${signalResult.error.message}`);
    if (departmentsResult.error) throw new Error(`Kunne ikke hente køretøjsafdelinger: ${departmentsResult.error.message}`);

    const profile = profileResult.data;
    const signal = signalResult.data ?? undefined;
    const vehicle = profile ? toVehicle2Hire(profile, signal, (departmentsResult.data ?? []).map((row) => row.department_id)) : null;
    const gps =
      profile && signal && signal.lat !== null && signal.lng !== null
        ? { vehicleId, lat: signal.lat, lng: signal.lng, updatedAtIso: signal.position_updated_at ?? null }
        : null;
    return { vehicle, gps };
  },
};
