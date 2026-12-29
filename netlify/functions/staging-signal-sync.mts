// Netlify SCHEDULED function, staging only: once a minute, brings the cars
// copied from production (doc/staging-refresh.md) up to date with
// production's live 2hire signals. Staging's own 2hire subscription only
// covers the demo customers' cars (2hire's TEST system), so without this
// the copied cars would stay frozen at the moment of the last refresh.
// Added 2026-12-22 (staging rework, step 4).
//
// Each run:
// 1. Finds the cars that come from production: vehicles of non-demo
//    customers (the copy) and the mirrored cars (live demo customer,
//    staging_mirrored_vehicles, 2026-12-29).
// 2. Reads production's last WINDOW_MINUTES of signal history and
//    current state for them, through the read-only login
//    staging_signal_reader (supabase/staging_signal_reader.sql, connection
//    string in the Netlify env var PROD_SIGNALS_DATABASE_URL).
// 3. Adds the history rows staging doesn't have yet (duplicates are ignored
//    by the same unique key the webhook relies on).
// 4. Applies production's newer current-state rows through
//    upsert_vehicle_signal_if_newer, exactly the rows production's webhook
//    applied there, and sends the same live-map messages it sends
//    (_shared/fleetBroadcast.ts).
// 5. Prunes those cars' history older than staging's 'signal_days' setting
//    (default 7; supabase/staging_signal_retention.sql), a batch per run.
// While a staging refresh runs, it locks the signal tables ("signal writes
// paused", scripts/refresh-staging/refresh-staging.mjs). The run then skips
// quietly (staging_signal_writes_paused(), supabase/staging_signal_retention.sql)
// instead of waiting into a statement timeout and an error alert; the next
// run after the refresh catches up through the overlapping window.
//
// The overlapping window makes each run idempotent and covers a missed run
// or a late delivery. Production is only ever read, and production never
// depends on staging.
//
// The function is deployed on production too (one codebase), where it
// returns at once: it only acts when it talks to the staging database
// (_shared/environment.ts).
import pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "./_shared/adminClient.js";
import { isStagingEnvironment } from "./_shared/environment.js";
import { loadMirroredVehicleIds } from "./_shared/twoHireCredentials.js";
import { withErrorReporting } from "./_shared/errorReport.js";
import { json } from "./_shared/http.js";
import { broadcastToFleetTopics } from "./_shared/fleetBroadcast.js";
import {
  checkSignalsConnectionString,
  chunk,
  liveUpdateFor,
  newerThanStaging,
  type LatestSignalRow,
} from "./_shared/stagingSignalSync.js";

/** How far back each run looks. Runs every minute, so this mostly re-reads rows it already has; the overlap is what makes a missed run or a late 2hire delivery harmless. */
const WINDOW_MINUTES = 30;

/** History rows deleted per run at most (prune_staging_signal_history): a day of all copied cars is about 50k rows, so this keeps up easily without long deletes. */
const PRUNE_BATCH = 5000;

/** Rows per history insert request. */
const INSERT_BATCH = 500;

/** Postgres "query_canceled", which a statement timeout raises. */
const STATEMENT_TIMEOUT = "57014";

/** True while a staging refresh holds the signal tables. If the check itself fails, false: the run goes on and any real error is reported as before. */
async function writesPaused(admin: SupabaseClient): Promise<boolean> {
  const { data, error } = await admin.rpc("staging_signal_writes_paused");
  if (error) {
    console.warn("[staging-signal-sync] staging_signal_writes_paused failed:", error.message);
    return false;
  }
  return data === true;
}

/**
 * A quiet 204 if `error` is a statement timeout caused by a refresh that
 * took the lock after this run's first check; otherwise null, and the caller
 * reports the error as usual.
 */
async function skippedForRefresh(admin: SupabaseClient, error: { code?: string }): Promise<Response | null> {
  if (error.code !== STATEMENT_TIMEOUT || !(await writesPaused(admin))) return null;
  console.log("[staging-signal-sync] a staging refresh started during this run — skipped.");
  return new Response(null, { status: 204 });
}

/** One vehicle_signal_history row as read from production. */
type HistoryRow = {
  vehicle_id: string;
  signal_type: string;
  signal_value: unknown;
  signal_timestamp: Date;
  created_at: Date;
};

/** Reads production's recent history and current state for the given cars, through the read-only login. */
async function readProduction(connectionString: string, vehicleIds: string[]) {
  const client = new pg.Client({
    connectionString,
    // Supabase's certificate isn't in Node's trust store; the project is
    // checked by name instead (checkSignalsConnectionString).
    ssl: { rejectUnauthorized: false },
    application_name: "fleetii-staging-signal-sync",
    connectionTimeoutMillis: 8000,
    statement_timeout: 15000,
  });
  await client.connect();
  try {
    const history = await client.query<HistoryRow>(
      `select vehicle_id, signal_type, signal_value, signal_timestamp, created_at
         from public.vehicle_signal_history
        where vehicle_id = any($1::uuid[]) and signal_timestamp >= now() - make_interval(mins => $2)`,
      [vehicleIds, WINDOW_MINUTES],
    );
    const latest = await client.query<Omit<LatestSignalRow, "signal_timestamp"> & { signal_timestamp: Date }>(
      `select vehicle_id, signal_type, signal_value, signal_timestamp
         from public.vehicle_signals_latest
        where vehicle_id = any($1::uuid[]) and signal_timestamp >= now() - make_interval(mins => $2)`,
      [vehicleIds, WINDOW_MINUTES],
    );
    return {
      history: history.rows,
      latest: latest.rows.map((r) => ({ ...r, signal_timestamp: r.signal_timestamp.toISOString() })),
    };
  } finally {
    await client.end().catch(() => {});
  }
}

const functionHandler = async () => {
  // Production (and anything that isn't the staging database): nothing to do.
  if (!isStagingEnvironment()) return new Response(null, { status: 204 });

  const rawUrl = process.env.PROD_SIGNALS_DATABASE_URL;
  if (!rawUrl) {
    console.log("[staging-signal-sync] PROD_SIGNALS_DATABASE_URL is not set — sync is off.");
    return new Response(null, { status: 204 });
  }
  const target = checkSignalsConnectionString(rawUrl);
  if (!target.ok) return json({ error: target.error }, 500);

  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) return json({ error: adminClientResult.error }, 500);
  const { admin } = adminClientResult;

  // A refresh holds the signal tables: skip this minute (see the top of this file).
  if (await writesPaused(admin)) {
    console.log("[staging-signal-sync] a staging refresh is running — skipped this minute.");
    return new Response(null, { status: 204 });
  }

  // 1. The cars that come from production: every vehicle of a non-demo
  // customer, and every mirrored car.
  const { data: sourceCostumers, error: costumersError } = await admin
    .from("costumers")
    .select("costumer_id")
    .eq("demo", false);
  if (costumersError) return json({ error: `costumers: ${costumersError.message}` }, 500);
  const sourceCostumerIds = (sourceCostumers ?? []).map((c) => c.costumer_id as string);
  const { data: vehicles, error: vehiclesError } = await admin
    .from("vehicle_profiles")
    .select("vehicle_id")
    .in("costumer_id", sourceCostumerIds);
  if (vehiclesError) return json({ error: `vehicle_profiles: ${vehiclesError.message}` }, 500);
  const mirroredVehicleIds = await loadMirroredVehicleIds(admin);
  const vehicleIds = [...new Set([...(vehicles ?? []).map((v) => v.vehicle_id as string), ...mirroredVehicleIds])];
  if (vehicleIds.length === 0) return new Response(null, { status: 204 });

  // 2. Production's recent signals for them.
  const production = await readProduction(target.connectionString, vehicleIds);

  // 3. History rows staging doesn't have yet.
  for (const batch of chunk(production.history, INSERT_BATCH)) {
    const { error } = await admin.from("vehicle_signal_history").upsert(
      batch.map((r) => ({
        vehicle_id: r.vehicle_id,
        signal_type: r.signal_type,
        signal_value: r.signal_value,
        signal_timestamp: r.signal_timestamp.toISOString(),
        created_at: r.created_at.toISOString(),
      })),
      { onConflict: "vehicle_id,signal_type,signal_timestamp", ignoreDuplicates: true },
    );
    if (error) return (await skippedForRefresh(admin, error)) ?? json({ error: `vehicle_signal_history: ${error.message}` }, 500);
  }

  // 4. Newer current state, then the live-map messages for what was applied.
  const { data: stagingLatest, error: latestError } = await admin
    .from("vehicle_signals_latest")
    .select("vehicle_id, signal_type, signal_timestamp")
    .in("vehicle_id", vehicleIds);
  if (latestError) return json({ error: `vehicle_signals_latest: ${latestError.message}` }, 500);

  let applied = 0;
  for (const row of newerThanStaging(production.latest, stagingLatest ?? [])) {
    const { data, error } = await admin.rpc("upsert_vehicle_signal_if_newer", {
      p_vehicle_id: row.vehicle_id,
      p_signal: row.signal_type,
      p_timestamp: row.signal_timestamp,
      p_data: row.signal_value,
    });
    if (error) return (await skippedForRefresh(admin, error)) ?? json({ error: `upsert_vehicle_signal_if_newer: ${error.message}` }, 500);
    if (!data) continue;
    applied++;
    const update = liveUpdateFor(row);
    if (update) {
      // Best effort, as in the webhook: the state is already stored.
      try {
        await broadcastToFleetTopics(admin, row.vehicle_id, update.event, update.payload);
      } catch (broadcastError) {
        console.error("[staging-signal-sync] live update failed:", broadcastError);
      }
    }
  }

  // 5. Keep the history at staging's signal_days. Best effort: a failed
  // prune is retried on the next run and never fails the sync.
  let pruned = 0;
  const { data: prunedRows, error: pruneError } = await admin.rpc("prune_staging_signal_history", { p_limit: PRUNE_BATCH });
  if (pruneError) console.error("[staging-signal-sync] prune failed:", pruneError.message);
  else pruned = typeof prunedRows === "number" ? prunedRows : 0;

  console.log(
    `[staging-signal-sync] ${vehicleIds.length} production cars, ${pruned} old history rows pruned: ${production.history.length} history rows read, ` +
      `${applied} current-state updates applied`,
  );
  return new Response(null, { status: 200 });
};

// Every minute, the shortest schedule Netlify allows.
// A plain object (no @netlify/functions Config type — not a dependency here);
// Netlify reads `schedule` from it statically at deploy time.
export const config = { schedule: "* * * * *" };

// Failures (throws and 5xx answers) are emailed to support, at most once an
// hour per error; see _shared/errorReport.ts.
export default withErrorReporting("staging-signal-sync", functionHandler);
