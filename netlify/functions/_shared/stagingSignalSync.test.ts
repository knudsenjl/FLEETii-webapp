// Tests for the staging signal sync's pure helpers (stagingSignalSync.ts):
// the connection-string guard, which current-state rows get applied, and the
// live-map messages.
import { describe, expect, it } from "vitest";
import {
  PRODUCTION_REF,
  STAGING_REF,
  checkSignalsConnectionString,
  chunk,
  liveUpdateFor,
  newerThanStaging,
  type LatestSignalRow,
} from "./stagingSignalSync.js";

const host = "aws-0-eu-north-1.pooler.supabase.com:5432/postgres";

describe("checkSignalsConnectionString", () => {
  it("accepts the signals reader on production", () => {
    const result = checkSignalsConnectionString(`postgresql://staging_signal_reader.${PRODUCTION_REF}:pw@${host}?sslmode=require`);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.connectionString).not.toContain("sslmode");
  });

  it("refuses staging, another project, another login, or garbage", () => {
    expect(checkSignalsConnectionString(`postgresql://postgres.${STAGING_REF}:pw@${host}`).ok).toBe(false);
    expect(checkSignalsConnectionString(`postgresql://staging_signal_reader.other:pw@${host}`).ok).toBe(false);
    expect(checkSignalsConnectionString(`postgresql://postgres.${PRODUCTION_REF}:pw@${host}`).ok).toBe(false);
    expect(checkSignalsConnectionString(`postgresql://staging_refresh_reader.${PRODUCTION_REF}:pw@${host}`).ok).toBe(false);
    expect(checkSignalsConnectionString("not a url").ok).toBe(false);
    expect(checkSignalsConnectionString(`https://staging_signal_reader.${PRODUCTION_REF}@x`).ok).toBe(false);
  });
});

const row = (vehicle: string, signal: string, iso: string, value: Record<string, unknown> = {}): LatestSignalRow => ({
  vehicle_id: vehicle,
  signal_type: signal,
  signal_value: value,
  signal_timestamp: iso,
});

describe("newerThanStaging", () => {
  it("keeps rows that are newer or missing on staging, drops equal or older ones", () => {
    const production = [
      row("a", "position", "2026-12-22T10:05:00Z"),
      row("a", "online", "2026-12-22T10:00:00Z"),
      row("b", "position", "2026-12-22T09:00:00Z"),
      row("c", "position", "2026-12-22T10:00:00Z"),
    ];
    const staging = [
      { vehicle_id: "a", signal_type: "position", signal_timestamp: "2026-12-22T10:04:00Z" },
      { vehicle_id: "a", signal_type: "online", signal_timestamp: "2026-12-22T10:00:00.000Z" },
      { vehicle_id: "b", signal_type: "position", signal_timestamp: "2026-12-22T09:30:00Z" },
    ];
    expect(newerThanStaging(production, staging).map((r) => `${r.vehicle_id}/${r.signal_type}`)).toEqual(["a/position", "c/position"]);
  });
});

describe("liveUpdateFor", () => {
  it("builds the webhook's position message", () => {
    expect(liveUpdateFor(row("a", "position", "2026-12-22T10:00:00Z", { latitude: "56.1", longitude: 10.2 }))).toEqual({
      event: "position",
      payload: { vehicleId: "a", lat: 56.1, lng: 10.2 },
    });
  });

  it("builds the webhook's trip_detected message", () => {
    expect(liveUpdateFor(row("a", "trip_detected", "2026-12-22T10:00:00.000Z", { value: true }))).toEqual({
      event: "trip_detected",
      payload: { vehicleId: "a", tripDetected: true, updatedAtIso: "2026-12-22T10:00:00.000Z" },
    });
  });

  it("sends nothing for other signals", () => {
    expect(liveUpdateFor(row("a", "online", "2026-12-22T10:00:00Z", { online: true }))).toBeNull();
  });
});

describe("chunk", () => {
  it("splits into chunks of at most the given size", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });
});
