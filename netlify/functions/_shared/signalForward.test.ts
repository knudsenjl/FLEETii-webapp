// Tests for signalForward.ts: the forward's settings, signing, parsing, and
// which readings production actually passes on to staging.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FORWARD_SIGNATURE_HEADER,
  FORWARD_TIMESTAMP_HEADER,
  clearForwardCostumerCache,
  forwardConfig,
  forwardReadingToStaging,
  isForwardSignatureValid,
  parseForwardedReading,
  signForward,
  type ForwardedReading,
} from "./signalForward.js";

const secret = "s".repeat(40);
const forwardedCostumer = "11111111-1111-4111-8111-111111111111";
const otherCostumer = "22222222-2222-4222-8222-222222222222";
const vehicleId = "33333333-3333-4333-8333-333333333333";

const reading: ForwardedReading = {
  vehicleId,
  signal: "position",
  timestampIso: "2026-12-28T10:00:00.000Z",
  data: { latitude: 55.6, longitude: 12.5 },
  applyCurrent: true,
};

/** A fake admin client whose vehicle_profiles lookup answers with `costumerId`, counting the lookups. */
function adminFor(costumerId: string | null) {
  const lookups = { count: 0 };
  const admin = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            lookups.count++;
            return { data: costumerId ? { costumer_id: costumerId } : null, error: null };
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient;
  return { admin, lookups };
}

const config = { url: "https://staging.example/forward", secret, costumerIds: new Set([forwardedCostumer]) };

describe("forwardConfig", () => {
  const env = { STAGING_FORWARD_URL: "https://dev.example/f", STAGING_FORWARD_SECRET: secret, STAGING_FORWARD_COSTUMER_IDS: ` ${forwardedCostumer} , ` };

  it("is on with all three settings, ids trimmed", () => {
    expect(forwardConfig(env)?.costumerIds).toEqual(new Set([forwardedCostumer]));
  });

  it("is off when any setting is missing, the secret is short, or the URL isn't https", () => {
    expect(forwardConfig({})).toBeNull();
    expect(forwardConfig({ ...env, STAGING_FORWARD_URL: undefined })).toBeNull();
    expect(forwardConfig({ ...env, STAGING_FORWARD_COSTUMER_IDS: " , " })).toBeNull();
    expect(forwardConfig({ ...env, STAGING_FORWARD_SECRET: "short" })).toBeNull();
    expect(forwardConfig({ ...env, STAGING_FORWARD_URL: "http://dev.example/f" })).toBeNull();
    expect(forwardConfig({ ...env, STAGING_FORWARD_URL: "not a url" })).toBeNull();
  });
});

describe("isForwardSignatureValid", () => {
  const body = JSON.stringify(reading);
  const now = 1_800_000_000;

  it("accepts the right signature within the time window", () => {
    expect(isForwardSignatureValid({ secret, timestamp: String(now), signature: signForward(secret, now, body), body, nowSeconds: now + 60 })).toBe(true);
  });

  it("refuses a wrong secret, a changed body, or a changed timestamp", () => {
    const signature = signForward(secret, now, body);
    expect(isForwardSignatureValid({ secret: "x".repeat(40), timestamp: String(now), signature, body, nowSeconds: now })).toBe(false);
    expect(isForwardSignatureValid({ secret, timestamp: String(now), signature, body: body + " ", nowSeconds: now })).toBe(false);
    expect(isForwardSignatureValid({ secret, timestamp: String(now + 1), signature, body, nowSeconds: now })).toBe(false);
  });

  it("refuses an old or future timestamp (replay)", () => {
    const old = now - 301;
    expect(isForwardSignatureValid({ secret, timestamp: String(old), signature: signForward(secret, old, body), body, nowSeconds: now })).toBe(false);
    const future = now + 301;
    expect(isForwardSignatureValid({ secret, timestamp: String(future), signature: signForward(secret, future, body), body, nowSeconds: now })).toBe(false);
  });

  it("refuses missing or malformed headers", () => {
    expect(isForwardSignatureValid({ secret, timestamp: null, signature: signForward(secret, now, body), body, nowSeconds: now })).toBe(false);
    expect(isForwardSignatureValid({ secret, timestamp: String(now), signature: null, body, nowSeconds: now })).toBe(false);
    expect(isForwardSignatureValid({ secret, timestamp: "abc", signature: signForward(secret, now, body), body, nowSeconds: now })).toBe(false);
    expect(isForwardSignatureValid({ secret, timestamp: String(now), signature: "zz", body, nowSeconds: now })).toBe(false);
    expect(isForwardSignatureValid({ secret: "", timestamp: String(now), signature: signForward("", now, body), body, nowSeconds: now })).toBe(false);
  });
});

describe("parseForwardedReading", () => {
  it("accepts a well-formed reading and normalises the timestamp", () => {
    expect(parseForwardedReading({ ...reading, timestampIso: "2026-12-28T11:00:00+01:00" })?.timestampIso).toBe("2026-12-28T10:00:00.000Z");
  });

  it("refuses wrong shapes", () => {
    expect(parseForwardedReading(null)).toBeNull();
    expect(parseForwardedReading({ ...reading, vehicleId: "not-a-uuid" })).toBeNull();
    expect(parseForwardedReading({ ...reading, signal: "Position; drop" })).toBeNull();
    expect(parseForwardedReading({ ...reading, timestampIso: "yesterday" })).toBeNull();
    expect(parseForwardedReading({ ...reading, data: [1, 2] })).toBeNull();
    expect(parseForwardedReading({ ...reading, applyCurrent: "yes" })).toBeNull();
  });
});

describe("forwardReadingToStaging", () => {
  beforeEach(() => clearForwardCostumerCache());

  it("sends a forwarded customer's reading, signed", async () => {
    const { admin } = adminFor(forwardedCostumer);
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await forwardReadingToStaging(admin, reading, config, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe(config.url);
    const body = init.body as string;
    expect(JSON.parse(body)).toEqual(reading);
    expect(
      isForwardSignatureValid({ secret, timestamp: init.headers[FORWARD_TIMESTAMP_HEADER], signature: init.headers[FORWARD_SIGNATURE_HEADER], body }),
    ).toBe(true);
  });

  it("sends nothing for another customer's car or an unknown car", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await forwardReadingToStaging(adminFor(otherCostumer).admin, reading, config, fetchImpl);
    clearForwardCostumerCache();
    await forwardReadingToStaging(adminFor(null).admin, reading, config, fetchImpl);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("remembers the car's customer between deliveries", async () => {
    const { admin, lookups } = adminFor(forwardedCostumer);
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await forwardReadingToStaging(admin, reading, config, fetchImpl);
    await forwardReadingToStaging(admin, reading, config, fetchImpl);
    expect(lookups.count).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("never throws when staging fails or is unreachable", async () => {
    const { admin } = adminFor(forwardedCostumer);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(forwardReadingToStaging(admin, reading, config, async () => new Response("", { status: 500 }))).resolves.toBeUndefined();
    await expect(
      forwardReadingToStaging(admin, reading, config, async () => {
        throw new Error("Staging svarede ikke inden for 3 sekunder.");
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
