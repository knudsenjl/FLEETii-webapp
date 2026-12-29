import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadMirroredVehicleIds, resolveTwoHireCredentials, sharesMirrorLogin, TwoHireNotConfiguredError, twoHireErrorStatus } from "./twoHireCredentials.js";

/** A service-role client stand-in whose costumers lookup returns `row`. */
function fakeAdmin(row: Record<string, string | boolean | null> | null, error: { message: string } | null = null): SupabaseClient {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: row, error }) };
  return { from: () => chain } as unknown as SupabaseClient;
}

describe("resolveTwoHireCredentials", () => {
  // Off staging: the test runner may load the staging database URL from .env,
  // which would switch on the demo-customer rule tested further down.
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://adjnqjziyblusrruqigt.supabase.co");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the costumer's own credentials when both are set", async () => {
    const admin = fakeAdmin({ name: "Alpha", twohire_client_id: "id", twohire_client_secret: "secret" });
    await expect(resolveTwoHireCredentials(admin, { costumerId: "alpha", vehicleId: null })).resolves.toEqual({ clientId: "id", clientSecret: "secret" });
  });

  it("throws TwoHireNotConfiguredError (-> 409) when the costumer has no credentials", async () => {
    const admin = fakeAdmin({ name: "Alpha", twohire_client_id: null, twohire_client_secret: null });
    const error = await resolveTwoHireCredentials(admin, { costumerId: "alpha", vehicleId: null }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TwoHireNotConfiguredError);
    expect(twoHireErrorStatus(error)).toBe(409);
  });

  it("throws TwoHireNotConfiguredError (-> 409) when there's no costumer at all", async () => {
    const error = await resolveTwoHireCredentials(fakeAdmin(null), { costumerId: null, vehicleId: null }).catch((e: unknown) => e);
    expect(twoHireErrorStatus(error)).toBe(409);
  });

  it("treats a failed DB lookup as a plain error (-> 502), not a configuration problem", async () => {
    const error = await resolveTwoHireCredentials(fakeAdmin(null, { message: "boom" }), { costumerId: "alpha", vehicleId: null }).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(TwoHireNotConfiguredError);
    expect(twoHireErrorStatus(error)).toBe(502);
  });
});

describe("twoHireErrorStatus", () => {
  it("maps any other error (2hire itself failing) to 502", () => {
    expect(twoHireErrorStatus(new Error('2hire "stop"-kommando fejlede (500).'))).toBe(502);
  });
});

describe("resolveTwoHireCredentials on staging (costumers.demo)", () => {
  const withCredentials = { name: "Kunde", twohire_client_id: "id", twohire_client_secret: "secret" };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("refuses a customer that isn't a demo customer (-> 409), even with credentials", async () => {
    vi.stubEnv("SUPABASE_URL", "https://owbbihnbocuczbdogzxv.supabase.co");
    const error = await resolveTwoHireCredentials(fakeAdmin({ ...withCredentials, demo: false }), { costumerId: "k", vehicleId: "v1" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TwoHireNotConfiguredError);
    expect(twoHireErrorStatus(error)).toBe(409);
  });

  it("allows a demo customer", async () => {
    vi.stubEnv("SUPABASE_URL", "https://owbbihnbocuczbdogzxv.supabase.co");
    await expect(resolveTwoHireCredentials(fakeAdmin({ ...withCredentials, demo: true }), { costumerId: "k", vehicleId: "v1" })).resolves.toEqual({
      clientId: "id",
      clientSecret: "secret",
    });
  });

  it("ignores the flag off staging (production database)", async () => {
    vi.stubEnv("SUPABASE_URL", "https://adjnqjziyblusrruqigt.supabase.co");
    await expect(resolveTwoHireCredentials(fakeAdmin({ ...withCredentials, demo: false }), { costumerId: "k", vehicleId: "v1" })).resolves.toEqual({
      clientId: "id",
      clientSecret: "secret",
    });
  });
});

/** A client whose staging tables hold one mirrored car ("sales") and production's login ("prod-id"); `failing` names a table whose lookup fails. */
function fakeStagingAdmin(costumer: Record<string, string | boolean | null>, failing?: string): SupabaseClient {
  const from = (table: string) => {
    const rows: Record<string, string>[] =
      table === "staging_mirror_credentials"
        ? [{ costumer_id: "demo", client_id: "prod-id", client_secret: "prod-secret" }]
        : [{ vehicle_id: "sales" }];
    let filtered = rows;
    const chain = {
      select: () => chain,
      eq: (column: string, value: string) => {
        filtered = rows.filter((row) => row[column] === value);
        return chain;
      },
      maybeSingle: async () => ({ data: costumer, error: null }),
      returns: async () => (table === failing ? { data: null, error: { message: "boom" } } : { data: filtered, error: null }),
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

describe("resolveTwoHireCredentials for a mirror customer (staging, per car)", () => {
  /** The demo customer with its own 2hire test login. */
  const mirrorRow = { name: "Demo Fleet A/S", demo: true, mirror_of_costumer_id: "prod-fleetii", twohire_client_id: "test-id", twohire_client_secret: "test-secret" };

  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://owbbihnbocuczbdogzxv.supabase.co");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("refuses a mirrored car by default (-> 409), so managing calls never reach production's 2hire", async () => {
    const error = await resolveTwoHireCredentials(fakeStagingAdmin(mirrorRow), { costumerId: "demo", vehicleId: "sales" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TwoHireNotConfiguredError);
    expect(twoHireErrorStatus(error)).toBe(409);
  });

  it("gives opted-in callers production's login and host for a mirrored car", async () => {
    await expect(
      resolveTwoHireCredentials(fakeStagingAdmin(mirrorRow), { costumerId: "demo", vehicleId: "sales", allowMirror: true }),
    ).resolves.toEqual({ clientId: "prod-id", clientSecret: "prod-secret", baseUrl: "https://adapter.2hire.io" });
  });

  it("uses the customer's own test login for its other cars and when there is no car yet, opted in or not", async () => {
    for (const opts of [{ vehicleId: "test-car" }, { vehicleId: "test-car", allowMirror: true }, { vehicleId: null }]) {
      await expect(resolveTwoHireCredentials(fakeStagingAdmin(mirrorRow), { costumerId: "demo", ...opts })).resolves.toEqual({
        clientId: "test-id",
        clientSecret: "test-secret",
      });
    }
  });

  it("refuses other cars and registration while the customer's own login is still production's", async () => {
    const row = { ...mirrorRow, twohire_client_id: "prod-id" };
    for (const vehicleId of ["test-car", null]) {
      const error = await resolveTwoHireCredentials(fakeStagingAdmin(row), { costumerId: "demo", vehicleId, allowMirror: true }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TwoHireNotConfiguredError);
    }
  });

  it("gives no credentials when a mirror lookup fails", async () => {
    for (const table of ["staging_mirror_credentials", "staging_mirrored_vehicles"]) {
      await expect(
        resolveTwoHireCredentials(fakeStagingAdmin(mirrorRow, table), { costumerId: "demo", vehicleId: "test-car", allowMirror: true }),
      ).rejects.toThrow("boom");
    }
  });

  it("knows no mirrored cars off staging, without a lookup", async () => {
    vi.stubEnv("SUPABASE_URL", "https://adjnqjziyblusrruqigt.supabase.co");
    const from = vi.fn();
    await expect(loadMirroredVehicleIds({ from } as unknown as SupabaseClient)).resolves.toEqual(new Set());
    expect(from).not.toHaveBeenCalled();
  });

  it("recognises production's login (used by 2hire-subscribe)", () => {
    const logins = [{ costumer_id: "demo", client_id: "prod-id", client_secret: "s" }];
    expect(sharesMirrorLogin("prod-id", logins)).toBe(true);
    expect(sharesMirrorLogin("test-id", logins)).toBe(false);
    expect(sharesMirrorLogin(null, logins)).toBe(false);
  });
});
