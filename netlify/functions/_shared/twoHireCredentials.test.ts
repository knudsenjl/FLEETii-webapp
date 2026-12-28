import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveTwoHireCredentials, TwoHireNotConfiguredError, twoHireErrorStatus } from "./twoHireCredentials.js";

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
    await expect(resolveTwoHireCredentials(admin, { costumerId: "alpha" })).resolves.toEqual({ clientId: "id", clientSecret: "secret" });
  });

  it("throws TwoHireNotConfiguredError (-> 409) when the costumer has no credentials", async () => {
    const admin = fakeAdmin({ name: "Alpha", twohire_client_id: null, twohire_client_secret: null });
    const error = await resolveTwoHireCredentials(admin, { costumerId: "alpha" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TwoHireNotConfiguredError);
    expect(twoHireErrorStatus(error)).toBe(409);
  });

  it("throws TwoHireNotConfiguredError (-> 409) when there's no costumer at all", async () => {
    const error = await resolveTwoHireCredentials(fakeAdmin(null), { costumerId: null }).catch((e: unknown) => e);
    expect(twoHireErrorStatus(error)).toBe(409);
  });

  it("treats a failed DB lookup as a plain error (-> 502), not a configuration problem", async () => {
    const error = await resolveTwoHireCredentials(fakeAdmin(null, { message: "boom" }), { costumerId: "alpha" }).catch((e: unknown) => e);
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
    const error = await resolveTwoHireCredentials(fakeAdmin({ ...withCredentials, demo: false }), { costumerId: "k" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TwoHireNotConfiguredError);
    expect(twoHireErrorStatus(error)).toBe(409);
  });

  it("allows a demo customer", async () => {
    vi.stubEnv("SUPABASE_URL", "https://owbbihnbocuczbdogzxv.supabase.co");
    await expect(resolveTwoHireCredentials(fakeAdmin({ ...withCredentials, demo: true }), { costumerId: "k" })).resolves.toEqual({
      clientId: "id",
      clientSecret: "secret",
    });
  });

  it("ignores the flag off staging (production database)", async () => {
    vi.stubEnv("SUPABASE_URL", "https://adjnqjziyblusrruqigt.supabase.co");
    await expect(resolveTwoHireCredentials(fakeAdmin({ ...withCredentials, demo: false }), { costumerId: "k" })).resolves.toEqual({
      clientId: "id",
      clientSecret: "secret",
    });
  });
});

describe("resolveTwoHireCredentials for a mirror customer (staging, live demo customer)", () => {
  const mirrorRow = { name: "Demo Fleet A/S", demo: true, mirror_of_costumer_id: "prod-fleetii", twohire_client_id: "id", twohire_client_secret: "secret" };

  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://owbbihnbocuczbdogzxv.supabase.co");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("refuses by default (-> 409), so managing calls never reach production's 2hire", async () => {
    const error = await resolveTwoHireCredentials(fakeAdmin(mirrorRow), { costumerId: "demo" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TwoHireNotConfiguredError);
    expect(twoHireErrorStatus(error)).toBe(409);
  });

  it("gives opted-in callers the credentials on 2hire's production host", async () => {
    await expect(resolveTwoHireCredentials(fakeAdmin(mirrorRow), { costumerId: "demo", allowMirror: true })).resolves.toEqual({
      clientId: "id",
      clientSecret: "secret",
      baseUrl: "https://adapter.2hire.io",
    });
  });

  it("leaves a normal demo customer on the site's own host (no baseUrl)", async () => {
    const result = await resolveTwoHireCredentials(fakeAdmin({ ...mirrorRow, mirror_of_costumer_id: null }), { costumerId: "demo", allowMirror: true });
    expect(result.baseUrl).toBeUndefined();
  });
});
