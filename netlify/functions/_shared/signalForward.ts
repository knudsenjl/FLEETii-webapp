// Passes production's 2hire signal readings for a few chosen customers on to
// staging the moment they arrive (live demo customer, 2026-12-28), so maps
// on dev.fleetii.dk move as live as production's. The sending half runs in
// production's 2hire-webhook.mts; the receiving half is
// staging-signal-forward.mts. staging-signal-sync.mts's per-minute pull stays
// as the safety net for anything the forward misses.
//
// Switched on only by three env vars on the PRODUCTION site:
// - STAGING_FORWARD_COSTUMER_IDS: comma-separated production costumer ids
//   whose cars are forwarded (production FLEETii's sales cars).
// - STAGING_FORWARD_URL: https://dev.fleetii.dk/.netlify/functions/staging-signal-forward
// - STAGING_FORWARD_SECRET: shared with the staging site (same value there),
//   at least 32 characters.
// Unset (staging, localhost, or production before setup): nothing is sent.
//
// Signing: HMAC-SHA256 (hex) of `${timestamp}.${body}`, with the timestamp
// in whole seconds in its own header. The receiver refuses a timestamp more
// than 5 minutes off, so a captured request can't be replayed later.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchWithTimeout } from "./fetchWithTimeout.js";

/** Header carrying the hex signature. */
export const FORWARD_SIGNATURE_HEADER = "x-fleetii-forward-signature";
/** Header carrying the signing time, Unix seconds. */
export const FORWARD_TIMESTAMP_HEADER = "x-fleetii-forward-timestamp";
/** How far the signing time may be from the receiver's clock, in seconds. */
export const FORWARD_TOLERANCE_SECONDS = 5 * 60;
/** Shortest secret accepted, so a placeholder like "test" can't switch the forward on. */
export const FORWARD_SECRET_MIN_LENGTH = 32;
/** The forward's own deadline: it runs after production has answered 2hire, but must not keep the Function alive long. */
const FORWARD_TIMEOUT_MS = 3000;
/** How long a vehicle's costumer id is remembered by a warm Function instance. */
const COSTUMER_CACHE_MS = 10 * 60 * 1000;

/** One forwarded reading: what staging needs to store it exactly as production did. */
export type ForwardedReading = {
  vehicleId: string;
  signal: string;
  /** ISO string (UTC) */
  timestampIso: string;
  data: Record<string, unknown>;
  /** Production applied it to current state (generic or allowlisted specific signal). */
  applyCurrent: boolean;
};

/** The forward's settings, or null when it is off. */
export type ForwardConfig = { url: string; secret: string; costumerIds: Set<string> };

/** Reads the three env vars (see the top of this file); null when any is missing or unusable. */
export function forwardConfig(env: Record<string, string | undefined> = process.env): ForwardConfig | null {
  const url = env.STAGING_FORWARD_URL?.trim();
  const secret = env.STAGING_FORWARD_SECRET ?? "";
  const costumerIds = new Set(
    (env.STAGING_FORWARD_COSTUMER_IDS ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
  if (!url || costumerIds.size === 0 || secret.length < FORWARD_SECRET_MIN_LENGTH) return null;
  try {
    if (new URL(url).protocol !== "https:") return null;
  } catch {
    return null;
  }
  return { url, secret, costumerIds };
}

/** The hex HMAC-SHA256 of `${timestampSeconds}.${body}`. */
export function signForward(secret: string, timestampSeconds: number, body: string): string {
  return createHmac("sha256", secret).update(`${timestampSeconds}.${body}`, "utf8").digest("hex");
}

/** True if `signature` is the right one for this body and time, and the time is within the tolerance. `nowSeconds` is injectable for tests. */
export function isForwardSignatureValid(args: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  body: string;
  nowSeconds?: number;
}): boolean {
  const { secret, timestamp, signature, body } = args;
  if (!secret || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp) || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const seconds = Number(timestamp);
  const now = args.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - seconds) > FORWARD_TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(signForward(secret, seconds, body), "hex");
  const provided = Buffer.from(signature, "hex");
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/** The reading in a forwarded body, or null if it doesn't have the expected shape. */
export function parseForwardedReading(value: unknown): ForwardedReading | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (
    typeof r.vehicleId !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(r.vehicleId) ||
    typeof r.signal !== "string" ||
    !/^[a-z_]{1,64}$/.test(r.signal) ||
    typeof r.timestampIso !== "string" ||
    !Number.isFinite(Date.parse(r.timestampIso)) ||
    !r.data ||
    typeof r.data !== "object" ||
    Array.isArray(r.data) ||
    typeof r.applyCurrent !== "boolean"
  ) {
    return null;
  }
  return {
    vehicleId: r.vehicleId,
    signal: r.signal,
    timestampIso: new Date(r.timestampIso).toISOString(),
    data: r.data as Record<string, unknown>,
    applyCurrent: r.applyCurrent,
  };
}

/** vehicleId -> costumer id, per warm Function instance (see COSTUMER_CACHE_MS). */
const costumerCache = new Map<string, { costumerId: string | null; at: number }>();

/** The costumer a vehicle belongs to, from the cache or vehicle_profiles. */
async function costumerOf(admin: SupabaseClient, vehicleId: string): Promise<string | null> {
  const cached = costumerCache.get(vehicleId);
  if (cached && Date.now() - cached.at < COSTUMER_CACHE_MS) return cached.costumerId;
  const { data, error } = await admin.from("vehicle_profiles").select("costumer_id").eq("vehicle_id", vehicleId).maybeSingle();
  if (error) throw new Error(`vehicle_profiles: ${error.message}`);
  const costumerId = (data?.costumer_id as string | undefined) ?? null;
  costumerCache.set(vehicleId, { costumerId, at: Date.now() });
  return costumerId;
}

/**
 * Sends the reading to staging if the car belongs to one of the configured
 * customers. Never throws: a failure is only logged, because production's
 * own handling of the delivery is already done and must never depend on
 * staging (and a staging outage must not raise production error alerts).
 */
export async function forwardReadingToStaging(
  admin: SupabaseClient,
  reading: ForwardedReading,
  config: ForwardConfig,
  fetchImpl: typeof fetchWithTimeout = fetchWithTimeout,
): Promise<void> {
  try {
    const costumerId = await costumerOf(admin, reading.vehicleId);
    if (!costumerId || !config.costumerIds.has(costumerId)) return;
    const body = JSON.stringify(reading);
    const timestamp = Math.floor(Date.now() / 1000);
    const res = await fetchImpl(config.url, {
      method: "POST",
      label: "Staging",
      timeoutMs: FORWARD_TIMEOUT_MS,
      headers: {
        "Content-Type": "application/json",
        [FORWARD_TIMESTAMP_HEADER]: String(timestamp),
        [FORWARD_SIGNATURE_HEADER]: signForward(config.secret, timestamp, body),
      },
      body,
    });
    if (!res.ok) console.warn(`[signal-forward] staging answered ${res.status} for ${reading.signal} of vehicle ${reading.vehicleId}.`);
  } catch (error) {
    console.warn(`[signal-forward] forward of ${reading.signal} for vehicle ${reading.vehicleId} failed:`, error instanceof Error ? error.message : error);
  }
}

/** Test helper: forgets the remembered costumer ids. */
export function clearForwardCostumerCache(): void {
  costumerCache.clear();
}
