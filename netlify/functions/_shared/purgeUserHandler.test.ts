// Tests for purge-user.mts ("Slet" on a blocked user): who it refuses, the
// "has reservations" answer the page asks about, and that reservations are
// only deleted when explicitly asked. Kept in _shared/ on purpose: Netlify
// deploys every file directly in netlify/functions/ as a Function.
import { beforeEach, describe, expect, it, vi } from "vitest";

const CALLER = "11111111-1111-4111-8111-111111111111";
const TARGET = "22222222-2222-4222-8222-222222222222";

const state = vi.hoisted(() => ({
  check: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("./errorReport.js", () => ({ withErrorReporting: (_name: string, handler: unknown) => handler }));
vi.mock("./serverAuth.js", () => ({ requireAdmin: async () => ({ ok: true, userId: CALLER }) }));
vi.mock("./userRemoval.js", () => ({ checkUserRemoval: state.check }));
vi.mock("./adminClient.js", () => ({ getAdminClient: () => ({ ok: true, admin: { rpc: state.rpc } }) }));

const { default: handler } = await import("../purge-user.mts");

/** A POST to purge-user with the given body. */
const request = (body: unknown) => new Request("https://x/.netlify/functions/purge-user", { method: "POST", body: JSON.stringify(body) });

describe("purge-user", () => {
  beforeEach(() => {
    state.check.mockReset().mockResolvedValue({ ok: true, target: { department_id: "d", role: "user", deleted_at: "2026-12-28T10:00:00Z" } });
    state.rpc.mockReset().mockResolvedValue({ data: { result: "purged", bookings: 0 }, error: null });
  });

  it("refuses deleting yourself", async () => {
    expect((await handler(request({ userId: CALLER }))).status).toBe(403);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("passes on the permission check's refusal", async () => {
    state.check.mockResolvedValue({ ok: false, status: 403, error: "Du kan kun slette brugere i din egen afdeling." });
    expect((await handler(request({ userId: TARGET }))).status).toBe(403);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("refuses a user who isn't blocked", async () => {
    state.check.mockResolvedValue({ ok: true, target: { department_id: "d", role: "user", deleted_at: null } });
    expect((await handler(request({ userId: TARGET }))).status).toBe(409);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("reports reservations without deleting them unless asked", async () => {
    state.rpc.mockResolvedValue({ data: { result: "has_bookings", bookings: 3 }, error: null });
    const res = await handler(request({ userId: TARGET }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ hasBookings: 3 });
    expect(state.rpc).toHaveBeenCalledWith("purge_user", { p_user_id: TARGET, p_delete_bookings: false });
  });

  it("deletes the reservations too only with deleteBookings: true", async () => {
    state.rpc.mockResolvedValue({ data: { result: "purged", bookings: 3 }, error: null });
    const res = await handler(request({ userId: TARGET, deleteBookings: true }));
    expect(res.status).toBe(200);
    expect(state.rpc).toHaveBeenCalledWith("purge_user", { p_user_id: TARGET, p_delete_bookings: true });
  });

  it("checks permissions without the last-admin rule (the user is already blocked)", async () => {
    await handler(request({ userId: TARGET }));
    expect(state.check).toHaveBeenCalledWith(expect.anything(), CALLER, TARGET, { protectLastAdmin: false });
  });
});
