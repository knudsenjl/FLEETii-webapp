// Pure helpers for staging-signal-sync.mts, the staging-only scheduled
// function that keeps the cars copied from production (doc/staging-refresh.md)
// up to date with production's live 2hire signals. Kept free of database and
// network access so they can be unit-tested (stagingSignalSync.test.ts).
// Added 2026-12-22.

/** Supabase project ref of the production database. */
export const PRODUCTION_REF = "adjnqjziyblusrruqigt";
/** Supabase project ref of the staging database. */
export const STAGING_REF = "owbbihnbocuczbdogzxv";
/** The read-only production login the sync uses (supabase/staging_signal_reader.sql). */
export const SIGNAL_READER_ROLE = "staging_signal_reader";

/** One row of vehicle_signals_latest ("current state"): the newest reading per vehicle and signal. */
export type LatestSignalRow = {
  vehicle_id: string;
  signal_type: string;
  signal_value: Record<string, unknown>;
  /** ISO string */
  signal_timestamp: string;
};

/**
 * Checks PROD_SIGNALS_DATABASE_URL: it must name the production project and
 * log in as the signals-only reader, so a mistake can never point the sync
 * at staging itself or at a login with more rights. Returns the connection
 * string without `sslmode` (node-postgres lets it override the explicit ssl
 * option), or an error text that names no secret.
 */
export function checkSignalsConnectionString(raw: string): { ok: true; connectionString: string } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "PROD_SIGNALS_DATABASE_URL is not a valid URL" };
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    return { ok: false, error: "PROD_SIGNALS_DATABASE_URL must start with postgresql://" };
  }
  const user = decodeURIComponent(url.username);
  const where = `${user}@${url.hostname}`;
  if (where.includes(STAGING_REF) || !where.includes(PRODUCTION_REF)) {
    return { ok: false, error: "PROD_SIGNALS_DATABASE_URL must point at the production project" };
  }
  if (user !== `${SIGNAL_READER_ROLE}.${PRODUCTION_REF}` && user !== SIGNAL_READER_ROLE) {
    return { ok: false, error: `PROD_SIGNALS_DATABASE_URL must log in as ${SIGNAL_READER_ROLE}` };
  }
  url.searchParams.delete("sslmode");
  return { ok: true, connectionString: url.toString() };
}

/**
 * Production's current-state rows that are newer than staging's, i.e. the
 * ones worth sending through upsert_vehicle_signal_if_newer (which would
 * ignore the rest anyway: this only saves the round trips). A row staging
 * doesn't have at all counts as newer.
 */
export function newerThanStaging(production: LatestSignalRow[], staging: Pick<LatestSignalRow, "vehicle_id" | "signal_type" | "signal_timestamp">[]): LatestSignalRow[] {
  const stagingTime = new Map<string, number>();
  for (const row of staging) stagingTime.set(`${row.vehicle_id}|${row.signal_type}`, Date.parse(row.signal_timestamp));
  return production.filter((row) => {
    const current = stagingTime.get(`${row.vehicle_id}|${row.signal_type}`);
    return current === undefined || Date.parse(row.signal_timestamp) > current;
  });
}

/**
 * The live-map message 2hire-webhook.mts would send for this reading, or null
 * when it sends none: a "position" moves the marker, a "trip_detected" flips
 * the driving icon. Same payload shapes as the webhook (see
 * VehicleContext.tsx's broadcast listener).
 */
export function liveUpdateFor(row: LatestSignalRow): { event: string; payload: Record<string, unknown> } | null {
  if (row.signal_type === "position") {
    return {
      event: "position",
      payload: { vehicleId: row.vehicle_id, lat: Number(row.signal_value.latitude), lng: Number(row.signal_value.longitude) },
    };
  }
  if (row.signal_type === "trip_detected") {
    return {
      event: "trip_detected",
      payload: { vehicleId: row.vehicle_id, tripDetected: Boolean(row.signal_value.value), updatedAtIso: row.signal_timestamp },
    };
  }
  return null;
}

/** Splits a list into chunks of at most `size` items (for batched inserts). */
export function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}
