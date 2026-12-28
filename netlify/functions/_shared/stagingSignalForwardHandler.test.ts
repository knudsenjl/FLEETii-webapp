// Tests for staging-signal-forward.mts: staging only, signed and fresh only,
// mirror customers' cars only, and a stored reading moves the live map.
// Kept in _shared/ on purpose: Netlify deploys every file directly in
// netlify/functions/ as a Function, test files included.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signForward, FORWARD_SIGNATURE_HEADER, FORWARD_TIMESTAMP_HEADER } from "./signalForward.js";

const state = vi.hoisted(() => ({
  staging: true,
  vehicleCostumer: "c-mirror" as string | null,
  mirrorOf: "prod-fleetii" as string | null,
  record: vi.fn(),
  broadcast: vi.fn(),
}));

vi.mock("./environment.js", () => ({ isStagingEnvironment: () => state.staging }));
vi.mock("./errorReport.js", () => ({ withErrorReporting: (_name: string, handler: unknown) => handler }));
vi.mock("./fleetBroadcast.js", () => ({ broadcastToFleetTopics: state.broadcast }));
vi.mock("./persistVehicleSignal.js", () => ({ recordSignalReading: state.record }));
vi.mock("./adminClient.js", () => ({
  getAdminClient: () => ({
    ok: true,
    admin: {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () =>
              table === "vehicle_profiles"
                ? { data: state.vehicleCostumer ? { costumer_id: state.vehicleCostumer } : null, error: null }
                : { data: { mirror_of_costumer_id: state.mirrorOf }, error: null },
          }),
        }),
      }),
    },
  }),
}));

const { default: handler } = await import("../staging-signal-forward.mts");

const secret = "f".repeat(40);
const body = JSON.stringify({
  vehicleId: "33333333-3333-4333-8333-333333333333",
  signal: "position",
  timestampIso: "2026-12-28T10:00:00.000Z",
  data: { latitude: 55.6, longitude: 12.5 },
  applyCurrent: true,
});

/** A forwarded request, signed now unless told otherwise. */
function request(opts: { secretUsed?: string; timestamp?: number; method?: string } = {}) {
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000);
  return new Request("https://dev.example/.netlify/functions/staging-signal-forward", {
    method: opts.method ?? "POST",
    headers: {
      [FORWARD_TIMESTAMP_HEADER]: String(timestamp),
      [FORWARD_SIGNATURE_HEADER]: signForward(opts.secretUsed ?? secret, timestamp, body),
    },
    body: opts.method === "GET" ? undefined : body,
  });
}

describe("staging-signal-forward", () => {
  beforeEach(() => {
    process.env.STAGING_FORWARD_SECRET = secret;
    state.staging = true;
    state.vehicleCostumer = "c-mirror";
    state.mirrorOf = "prod-fleetii";
    state.record.mockReset().mockResolvedValue({ ok: true, applied: true });
    state.broadcast.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    delete process.env.STAGING_FORWARD_SECRET;
    vi.restoreAllMocks();
  });

  it("answers 404 when not on the staging database", async () => {
    state.staging = false;
    expect((await handler(request())).status).toBe(404);
    expect(state.record).not.toHaveBeenCalled();
  });

  it("refuses a wrong signature or an old timestamp with 401", async () => {
    expect((await handler(request({ secretUsed: "x".repeat(40) }))).status).toBe(401);
    expect((await handler(request({ timestamp: Math.floor(Date.now() / 1000) - 600 }))).status).toBe(401);
    expect(state.record).not.toHaveBeenCalled();
  });

  it("answers 503 when its own secret is missing", async () => {
    delete process.env.STAGING_FORWARD_SECRET;
    expect((await handler(request())).status).toBe(503);
  });

  it("refuses a car that isn't a mirror customer's (403) or unknown (404)", async () => {
    state.mirrorOf = null;
    expect((await handler(request())).status).toBe(403);
    state.vehicleCostumer = null;
    expect((await handler(request())).status).toBe(404);
    expect(state.record).not.toHaveBeenCalled();
  });

  it("stores a mirror car's reading and moves the live map", async () => {
    const res = await handler(request());
    expect(res.status).toBe(200);
    expect(state.record).toHaveBeenCalledTimes(1);
    expect(state.broadcast).toHaveBeenCalledWith(expect.anything(), "33333333-3333-4333-8333-333333333333", "position", {
      vehicleId: "33333333-3333-4333-8333-333333333333",
      lat: 55.6,
      lng: 12.5,
    });
  });

  it("sends no live message for a stale reading", async () => {
    state.record.mockResolvedValue({ ok: true, applied: false });
    expect((await handler(request())).status).toBe(200);
    expect(state.broadcast).not.toHaveBeenCalled();
  });
});
