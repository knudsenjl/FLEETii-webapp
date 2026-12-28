// Netlify Function, staging only: receives the 2hire signal readings that
// production's 2hire-webhook.mts passes on for the cars of staging's mirror
// customers (costumers.mirror_of_costumer_id; live demo customer,
// 2026-12-28), and stores them exactly as production did, so maps on
// dev.fleetii.dk move within a second instead of waiting for
// staging-signal-sync.mts's per-minute pull (which stays as the safety net).
//
// Checks, in order:
// 1. Staging database only (_shared/environment.ts): 404 anywhere else, so
//    production's copy of this code accepts nothing.
// 2. The request is signed with STAGING_FORWARD_SECRET and at most 5
//    minutes old (_shared/signalForward.ts): 401 otherwise.
// 3. The car belongs to a mirror customer: 403 otherwise. Copied non-demo
//    cars come only through the pull; demo customers' own cars only through
//    staging's own 2hire webhook.
// Then the reading is written through recordSignalReading (duplicates
// ignored, current state only if newer) and the same live-map message as
// production's webhook is sent (_shared/fleetBroadcast.ts).
//
// Refusals are 4xx, so they're not emailed as error alerts; production only
// logs the status.
import { getAdminClient } from "./_shared/adminClient.js";
import { isStagingEnvironment } from "./_shared/environment.js";
import { withErrorReporting } from "./_shared/errorReport.js";
import { json } from "./_shared/http.js";
import { broadcastToFleetTopics } from "./_shared/fleetBroadcast.js";
import { recordSignalReading } from "./_shared/persistVehicleSignal.js";
import { liveUpdateFor } from "./_shared/stagingSignalSync.js";
import {
  FORWARD_SECRET_MIN_LENGTH,
  FORWARD_SIGNATURE_HEADER,
  FORWARD_TIMESTAMP_HEADER,
  isForwardSignatureValid,
  parseForwardedReading,
} from "./_shared/signalForward.js";

/** Largest body accepted; a real reading is well under 2 KB. */
const MAX_BODY_BYTES = 16 * 1024;

const functionHandler = async (req: Request) => {
  if (!isStagingEnvironment()) return new Response("Not found", { status: 404 });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const secret = process.env.STAGING_FORWARD_SECRET ?? "";
  if (secret.length < FORWARD_SECRET_MIN_LENGTH) {
    // A real setup fault (production forwards, staging can't check): 503 so
    // it's reported, at most once an hour (_shared/errorReport.ts).
    console.error("[staging-signal-forward] STAGING_FORWARD_SECRET is not set (or too short) on this site.");
    return json({ error: "Serveren mangler STAGING_FORWARD_SECRET." }, 503);
  }

  // The signature covers the exact bytes sent, so read the body as text once.
  const rawBody = await req.text();
  if (rawBody.length > MAX_BODY_BYTES) return json({ error: "For stor anmodning." }, 413);
  const signed = isForwardSignatureValid({
    secret,
    timestamp: req.headers.get(FORWARD_TIMESTAMP_HEADER),
    signature: req.headers.get(FORWARD_SIGNATURE_HEADER),
    body: rawBody,
  });
  if (!signed) {
    console.warn(`[staging-signal-forward] signature or timestamp refused (body length ${rawBody.length}).`);
    return json({ error: "Ugyldig signatur." }, 401);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }
  const reading = parseForwardedReading(parsed);
  if (!reading) return json({ error: "Ugyldig anmodning." }, 400);

  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) return json({ error: adminClientResult.error }, adminClientResult.status);
  const { admin } = adminClientResult;

  // Only cars of a mirror customer.
  const { data: vehicle, error: vehicleError } = await admin
    .from("vehicle_profiles")
    .select("costumer_id")
    .eq("vehicle_id", reading.vehicleId)
    .maybeSingle();
  if (vehicleError) return json({ error: `vehicle_profiles: ${vehicleError.message}` }, 500);
  if (!vehicle) return json({ error: "Ukendt køretøj." }, 404);
  const { data: costumer, error: costumerError } = await admin
    .from("costumers")
    .select("mirror_of_costumer_id")
    .eq("costumer_id", vehicle.costumer_id)
    .maybeSingle();
  if (costumerError) return json({ error: `costumers: ${costumerError.message}` }, 500);
  if (!costumer?.mirror_of_costumer_id) {
    console.warn(`[staging-signal-forward] vehicle ${reading.vehicleId} is not a mirror customer's car — refused.`);
    return json({ error: "Køretøjet spejles ikke." }, 403);
  }

  const recorded = await recordSignalReading(admin, reading);
  if (!recorded.ok) {
    if (recorded.unknownVehicle) return json({ error: "Ukendt køretøj." }, 404);
    return json({ error: recorded.message }, 500);
  }

  // Same live-map message as production's webhook, for what was applied.
  // Best effort: the state is already stored.
  if (recorded.applied) {
    const update = liveUpdateFor({
      vehicle_id: reading.vehicleId,
      signal_type: reading.signal,
      signal_value: reading.data,
      signal_timestamp: reading.timestampIso,
    });
    if (update) {
      try {
        await broadcastToFleetTopics(admin, reading.vehicleId, update.event, update.payload);
      } catch (broadcastError) {
        console.error("[staging-signal-forward] live update failed:", broadcastError);
      }
    }
  }

  return json({ ok: true, applied: recorded.applied }, 200);
};

// Failures (throws and 5xx answers) are emailed to support, at most once an
// hour per error; see _shared/errorReport.ts.
export default withErrorReporting("staging-signal-forward", functionHandler);
