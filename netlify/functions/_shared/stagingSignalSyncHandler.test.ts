// Tests for staging-signal-sync.mts's skip while a staging refresh holds the
// signal tables: a quiet 204, production never read. Kept in _shared/ on
// purpose: Netlify deploys every file directly in netlify/functions/ as a
// Function, test files included.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  paused: true,
  pgConnect: vi.fn(),
  from: vi.fn(),
}));

vi.mock("./environment.js", () => ({ isStagingEnvironment: () => true }));
vi.mock("./errorReport.js", () => ({ withErrorReporting: (_name: string, handler: unknown) => handler }));
vi.mock("./fleetBroadcast.js", () => ({ broadcastToFleetTopics: vi.fn() }));
vi.mock("pg", () => ({
  default: {
    Client: class {
      connect = state.pgConnect;
    },
  },
}));
vi.mock("./adminClient.js", () => ({
  getAdminClient: () => ({
    ok: true,
    admin: {
      rpc: async (name: string) => (name === "staging_signal_writes_paused" ? { data: state.paused, error: null } : { data: 0, error: null }),
      from: state.from,
    },
  }),
}));

const { default: handler } = await import("../staging-signal-sync.mts");

describe("staging-signal-sync during a staging refresh", () => {
  beforeEach(() => {
    process.env.PROD_SIGNALS_DATABASE_URL = "postgresql://staging_signal_reader.adjnqjziyblusrruqigt:x@aws-0-eu-north-1.pooler.supabase.com:5432/postgres";
    state.pgConnect.mockReset();
    state.from.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    delete process.env.PROD_SIGNALS_DATABASE_URL;
    vi.restoreAllMocks();
  });

  it("skips quietly (204) without reading production or staging tables", async () => {
    state.paused = true;
    const res = await handler();
    expect(res.status).toBe(204);
    expect(state.pgConnect).not.toHaveBeenCalled();
    expect(state.from).not.toHaveBeenCalled();
  });

  it("goes on as usual when no refresh is running", async () => {
    state.paused = false;
    // No copied customers and no mirrored cars, which ends the run early.
    const empty = { data: [], error: null };
    state.from.mockReturnValue({ select: () => ({ eq: async () => empty, in: async () => empty, returns: async () => empty }) });
    const res = await handler();
    expect(res.status).toBe(204);
    expect(state.from).toHaveBeenCalledWith("costumers");
    expect(state.from).toHaveBeenCalledWith("staging_mirrored_vehicles");
    expect(state.pgConnect).not.toHaveBeenCalled();
  });
});
