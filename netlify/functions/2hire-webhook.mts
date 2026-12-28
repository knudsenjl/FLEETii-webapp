// Netlify Function: public webhook callback for 2hire's generic AND
// specific vehicle signals (both topic kinds, subscribed to via
// 2hire-subscribe.mts). Every delivery — known or not — is recorded into
// `vehicle_signal_history` (append-only, service-role write, see
// vehicle_signal_history_table.sql), so nothing 2hire sends is ever
// silently lost. On top of that, the GENERIC signals this app actually
// tracks live (online, position, distance_covered, autonomy_percentage, ...)
// ALSO update the `vehicle_signals` "current state" table (service-role
// write — there is no SQL INSERT/UPDATE policy for this table, see
// vehicle_signals_table.sql), which liveVehicleDataSource.ts then reads
// (RLS-gated, authenticated users only) to serve VehicleGPS2Hire data. These
// two writes are deliberately independent: an unrecognized signal still
// gets a history row even though it has no live-state column to update yet.
// "Specific" signals (model/OEM-specific — names and payload shapes vary by
// vehicle profile, unlike the fixed generic vocabulary) only get the
// history row UNLESS explicitly allowlisted in
// SPECIFIC_SIGNALS_APPLIED_TO_CURRENT_STATE below — an arbitrary specific
// name isn't safe to run through upsert_vehicle_signal_if_newer()'s generic
// mapping (see vehicle_signals_upsert_if_newer_function.sql) since a
// different OEM's own signal name could coincidentally collide with a real
// generic one, but a deliberately named, known-safe exception (the
// TRACKED_SPECIFIC_SIGNALS in _shared/twoHireClient.ts: "external_voltage",
// and "trip_detected" — confirmed by 2hire to genuinely be a "specific" signal,
// not generic as vehicle_signals_add_trip_detected.sql originally assumed)
// is fine to apply the same way a generic signal would be.
// A "position" or "trip_detected" signal additionally pushes a Realtime
// Broadcast message (see broadcastToFleetTopics in _shared/fleetBroadcast.ts,
// called from the bottom of the handler) straight to any browser currently connected — see
// VehicleContext.tsx's own "fleet-positions:*" broadcast listener, which
// keeps a channel open for every authenticated session (not just while a
// "Live" map toggle is on), so the map marker/health icons/driving-vehicle
// icon all update the instant 2hire reports a change instead of every page
// having to poll or wait for its own next full fetch. Sent to TWO topics:
// the vehicle's own "fleet-positions:<costumerId>" (what that costumer's
// own users/admins subscribe to) AND the fixed "fleet-positions:sysadm"
// (what a sysadm subscribes to instead, since they need every costumer's
// updates at once, e.g. FleetManagementPage's "Alle" filter) — see
// fleet_positions_realtime_authorization.sql's RLS policy on
// realtime.messages, which is what actually restricts who may receive each
// topic; sending to both here is just picking the right addressees, not the
// security boundary itself.
//
// Forward to staging (2026-12-28): after a reading is stored, readings of
// the customers in STAGING_FORWARD_COSTUMER_IDS are passed on to staging's
// mirror customer (_shared/signalForward.ts), after the answer to 2hire,
// through context.waitUntil. Off unless its env vars are set (production
// site only); a failure there is only logged and never changes the answer.
//
// The two writes go through recordSignalReading (_shared/persistVehicleSignal.ts),
// shared with staging-signal-forward.mts.
//
// Docs: https://developer.2hire.io/docs/receiving-signals
import { getAdminClient } from "./_shared/adminClient.js";
import { isWebhookSignatureValid } from "./_shared/webhookSignature.js";
import { TRACKED_SPECIFIC_SIGNALS } from "./_shared/twoHireClient.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";
import { broadcastToFleetTopics } from "./_shared/fleetBroadcast.js";
import { recordSignalReading } from "./_shared/persistVehicleSignal.js";
import { forwardConfig, forwardReadingToStaging } from "./_shared/signalForward.js";

const TOPIC_PATTERN = /^vehicle:([^:]+):(generic|specific):([a-z_]+)$/;

/** "Specific" signal names that ARE applied to vehicle_signals "current state" despite arriving under the "specific" topic kind — see this file's own header comment for why this needs to be an explicit, known-safe allowlist rather than every specific signal. */
const SPECIFIC_SIGNALS_APPLIED_TO_CURRENT_STATE = new Set<string>(TRACKED_SPECIFIC_SIGNALS);

type SignalPayload = { timestamp: number; data: Record<string, unknown> };
type WebhookBody = { topic: string; payload: SignalPayload };

/** The part of Netlify's Function context used here (no @netlify/functions dependency). */
type FunctionContext = { waitUntil?: (promise: Promise<unknown>) => void };

const functionHandler = async (req: Request, context?: FunctionContext) => {
  const url = new URL(req.url);

  // WebSub-style subscription confirmation: 2hire GETs the callback once
  // with hub.challenge and expects it echoed back verbatim.
  if (req.method === "GET") {
    const challenge = url.searchParams.get("hub.challenge");
    if (!challenge) {
      console.warn("[2hire-webhook] GET with no hub.challenge — not a subscription confirmation we recognize.");
      return new Response("Missing hub.challenge", { status: 400 });
    }
    return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }

  if (req.method !== "POST") {
    console.warn(`[2hire-webhook] rejected method: ${req.method}`);
    return json({ error: "Method not allowed" }, 405);
  }

  // An unsigned POST can't be a 2hire delivery: refuse it quietly (401, no
  // support alert) before looking at the configuration, so an anonymous POST
  // on a site without the secret no longer triggers a 500 + alert (code
  // review 2026-12-27, L11). A SIGNED delivery without a configured secret is
  // still a real fault, reported below.
  if (!req.headers.get("x-hub-signature")) {
    return json({ error: "Ugyldig signatur." }, 401);
  }

  const secret = process.env.TWOHIRE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[2hire-webhook] TWOHIRE_WEBHOOK_SECRET is not set — cannot validate any delivery.");
    return json({ error: "Serveren mangler TWOHIRE_WEBHOOK_SECRET." }, 500);
  }
  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) {
    console.error("[2hire-webhook] getAdminClient() failed:", adminClientResult.error);
    return json({ error: adminClientResult.error }, adminClientResult.status);
  }
  const { admin } = adminClientResult;

  // Signature validation needs the exact raw bytes 2hire signed, so read the
  // body as text once — never JSON.parse first and re-stringify.
  const rawBody = await req.text();
  const signatureHeader = req.headers.get("x-hub-signature") ?? "";
  if (!isWebhookSignatureValid(rawBody, secret, signatureHeader)) {
    // Diagnostic-only: never logs the secret or the computed/expected
    // signature, just enough to tell a genuinely bad/missing signature
    // apart from e.g. 2hire silently changing their signing scheme — header
    // PRESENCE and body LENGTH, nothing that could help forge one. The
    // topic itself isn't secret (it's just "vehicle:<id>:generic:<name>",
    // no different from what a valid delivery's history row already
    // records), so it's safe to best-effort peek at it here PURELY for
    // logging — this does NOT mean the body is trusted or processed, the
    // request is still rejected with 401 either way; this is only here to
    // tell whether failures cluster on one vehicle/costumer/signal type or
    // are spread evenly (see 2026-09-10 intermittent-GPS-gap investigation).
    let unverifiedTopic = "unparseable";
    try {
      unverifiedTopic = (JSON.parse(rawBody) as { topic?: string }).topic ?? "(no topic field)";
    } catch {
      // leave as "unparseable" — not valid JSON either
    }
    console.warn(
      `[2hire-webhook] signature validation failed — x-hub-signature ${signatureHeader ? "present" : "MISSING"}, body length ${rawBody.length}, unverified topic: "${unverifiedTopic}".`,
    );
    return json({ error: "Ugyldig signatur." }, 401);
  }

  let body: WebhookBody;
  try {
    body = JSON.parse(rawBody) as WebhookBody;
  } catch {
    console.warn(`[2hire-webhook] body was not valid JSON (length ${rawBody.length}): ${rawBody.slice(0, 500)}`);
    return json({ error: "Ugyldig anmodning." }, 400);
  }

  // A valid signature only proves 2hire sent it, not that it has the shape
  // used below: a missing/non-numeric timestamp made `new Date(...)
  // .toISOString()` throw and the delivery end as an unhandled 500 (code
  // review 2026-09-26). Anything malformed is acknowledged (so 2hire
  // doesn't retry a delivery that can never succeed) and logged.
  const payload = body?.payload;
  if (
    typeof body?.topic !== "string" ||
    !payload ||
    typeof payload.timestamp !== "number" ||
    !Number.isFinite(payload.timestamp) ||
    typeof payload.data !== "object" ||
    payload.data === null
  ) {
    console.warn(`[2hire-webhook] malformed payload dropped: ${rawBody.slice(0, 500)}`);
    return json({ ok: true }, 200);
  }

  const topicMatch = TOPIC_PATTERN.exec(body.topic);
  if (!topicMatch) {
    // Not a shape we recognize at all — acknowledge so 2hire doesn't retry,
    // but do nothing with it. There's no vehicle_id/signal name to record
    // here, so there's nothing meaningful to put in the history table
    // either. Still worth a log line: this is otherwise a completely silent
    // drop, and the exact raw topic string is the one thing that can tell
    // us whether 2hire is sending something this regex just doesn't expect.
    console.warn(`[2hire-webhook] topic did not match TOPIC_PATTERN, dropped: "${body.topic}"`);
    return json({ ok: true }, 200);
  }

  const [, vehicleId, topicKind, signal] = topicMatch;
  console.log(`[2hire-webhook] received ${topicKind}/${signal} for vehicle ${vehicleId}, signal_timestamp ${new Date(body.payload.timestamp).toISOString()}`);

  // Every signal delivery gets a history row — generic or specific, known
  // or not, see this file's own header comment and
  // vehicle_signal_history_table.sql (duplicates ignored: 2hire sends every
  // reading twice with the same signal_timestamp, see recordSignalReading).
  //
  // GENERIC signals, plus the small explicit allowlist of "specific"
  // signals in SPECIFIC_SIGNALS_APPLIED_TO_CURRENT_STATE above, also update
  // vehicle_signals "current state" — every OTHER "specific" signal's name
  // varies by vehicle profile and could coincidentally collide with a
  // generic one (e.g. some OEM's own "online"), so those get the history
  // row only. upsert_vehicle_signal_if_newer() guards against a stale,
  // out-of-order delivery overwriting a fresher one; `signalApplied`
  // (false for a stale or history-only reading) gates the live broadcasts
  // below, so a discarded stale delivery can't flash the map to a wrong
  // position.
  const timestampIso = new Date(body.payload.timestamp).toISOString();
  const applyCurrent = topicKind === "generic" || SPECIFIC_SIGNALS_APPLIED_TO_CURRENT_STATE.has(signal);
  const recorded = await recordSignalReading(admin, { vehicleId, signal, timestampIso, data: body.payload.data, applyCurrent });
  if (!recorded.ok) {
    // Foreign-key violation on the history row — 2hire is reporting a
    // signal for a vehicle_id vehicle_profiles has never heard of. A real,
    // expected case (confirmed 2026-09-10): the subscription is a wildcard
    // covering every vehicle 2hire's account knows, which can include a
    // device registered there but not (yet) onboarded into FLEETii, or one
    // deleted here without being unsubscribed there. Retrying can never fix
    // it, so acknowledge with 200 rather than 500 (which would make 2hire
    // retry forever), but log it so it stays visible.
    if (recorded.unknownVehicle) {
      console.warn(
        `[2hire-webhook] ignoring ${topicKind}/${signal} for unknown vehicle_id ${vehicleId} (not in vehicle_profiles — registered with 2hire but not yet onboarded into FLEETii, or deleted here without being unsubscribed there).`,
      );
      return json({ ok: true }, 200);
    }
    console.error("[2hire-webhook] failed to record signal:", recorded.message);
    return json({ error: recorded.message }, 500);
  }
  const signalApplied = recorded.applied;
  if (applyCurrent && !signalApplied) {
    console.log(`[2hire-webhook] ${signal} for vehicle ${vehicleId} was NOT applied to current state (stale/out-of-order delivery, per upsert_vehicle_signal_if_newer).`);
  }

  // Stored: pass it on to staging's mirror customer if this car is one of
  // the forwarded customers' (see the header comment). After the answer to
  // 2hire when the platform offers waitUntil; otherwise awaited (it never
  // throws and gives up after 3 s).
  const forward = forwardConfig();
  if (forward) {
    const sending = forwardReadingToStaging(admin, { vehicleId, signal, timestampIso, data: body.payload.data, applyCurrent }, forward);
    if (context?.waitUntil) context.waitUntil(sending);
    else await sending;
  }

  // Pushes the new position straight to any connected browser (see
  // broadcastToFleetTopics/VehicleContext.tsx's own "fleet-positions:*"
  // listener above) — a plain Realtime Broadcast message, not tied to any
  // table, so this needs no table publication/postgres_changes setup
  // (unlike a postgres_changes subscription, which was considered and
  // rejected as overbuilt for this). httpSend() posts over REST without
  // holding a WebSocket open, which is what makes this safe to call from a
  // single, short-lived function invocation. Best-effort: a failure here is
  // logged, never turned into a failed response to 2hire — the
  // vehicle_signals write above already persisted the real state, so a
  // missed broadcast just means the map isn't live-updated until the next
  // page load/refresh, not a data loss.
  if (topicKind === "generic" && signal === "position" && signalApplied) {
    try {
      await broadcastToFleetTopics(admin, vehicleId, "position", {
        vehicleId,
        lat: Number(body.payload.data.latitude),
        lng: Number(body.payload.data.longitude),
      });
    } catch (broadcastError) {
      console.error("[2hire-webhook] failed to broadcast live position:", broadcastError);
    }
  }

  // Same idea as the position broadcast just above, for trip_detected —
  // added 2026-09-11 so the driving-vehicle CarGlyph (VehicleDetailsPage's
  // header, BookingPage's hero card, VehiclesPage's fleet table) and
  // VehicleDetailsPage/BookingDetailsPage's "Live" auto-stop-when-parked
  // behavior (see VehicleContext.tsx) both react the instant 2hire reports
  // a trip starting/stopping, instead of only refreshing on the next page
  // load. `data.value` is 2hire's actual payload shape for this one signal
  // (confirmed 2026-09-11 — NOT keyed by the signal's own name like
  // "online"/"locked" are, see fix_vehicle_signals_view_trip_detected_key.sql
  // for the same discovery fixing the DB-side view).
  if (topicKind === "specific" && signal === "trip_detected" && signalApplied) {
    try {
      await broadcastToFleetTopics(admin, vehicleId, "trip_detected", {
        vehicleId,
        tripDetected: Boolean(body.payload.data.value),
        updatedAtIso: timestampIso,
      });
    } catch (broadcastError) {
      console.error("[2hire-webhook] failed to broadcast trip_detected:", broadcastError);
    }
  }

  return json({ ok: true }, 200);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("2hire-webhook", functionHandler);
