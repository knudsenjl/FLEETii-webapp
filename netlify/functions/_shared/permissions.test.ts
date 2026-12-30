// Permission tests for the Netlify Functions that decide who may act on whom
// (code review 2026-12-27, M28): delete-user, unblock-user, update-user and
// set-vehicle-lock, each run as sysadm / admin / user / receptionist against
// targets in the caller's Hjemmeafdeling, a granted department, another
// department of the same costumer, and another costumer.
//
// The handlers run for real, and so do serverAuth.ts (requireUser/
// requireAdmin, including the deactivated-costumer check), adminClient.ts and
// departmentLookup.ts. Only @supabase/supabase-js's createClient is replaced:
// it returns an in-memory fake database (below) that understands the handful
// of query-builder calls these Functions make. The real 2hire command
// (sendAndRecordLock) and the support-alert wrapper are stubbed, so nothing
// leaves the test.
//
// The fake has no RLS: that is right here, because these Functions use the
// service role, which bypasses RLS. Their own checks are the whole boundary,
// and that is what these tests pin down.
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A row of the fake database. */
type Row = Record<string, unknown>;

/** The fake database's state, shared by every client createClient hands out. Reset before each test. */
type FakeDb = {
  tables: Record<string, Row[]>;
  /** user ids whose bearer token auth.getUser accepts (the token is the user id itself). */
  authUsers: Set<string>;
  /** Every auth.admin.updateUserById call, in order. */
  authUpdates: { userId: string; attrs: Row }[];
  /** Every .update() that matched rows: table, values and how many rows. */
  writes: { table: string; values: Row; matched: number }[];
  /** Makes .update() on this table fail with this message. */
  failUpdate: Record<string, string>;
};

const fake = vi.hoisted(() => {
  const state: { db: FakeDb | null } = { db: null };
  return state;
});

vi.mock("@supabase/supabase-js", () => ({ createClient: () => makeFakeClient() }));
vi.mock("./errorReport.js", () => ({
  // Passthrough: a 5xx shows up in the test's own status assertion instead of trying to email support.
  withErrorReporting: (_name: string, handler: (req: Request) => Promise<Response>) => handler,
}));
vi.mock("./vehicleLock.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./vehicleLock.js")>()),
  sendAndRecordLock: vi.fn(async () => ({ ok: true })),
}));

import deleteUser from "../delete-user.mts";
import unblockUser from "../unblock-user.mts";
import updateUser from "../update-user.mts";
import setVehicleLock from "../set-vehicle-lock.mts";
import { sendAndRecordLock } from "./vehicleLock.js";

// ---------------------------------------------------------------------------
// Fake Supabase client
// ---------------------------------------------------------------------------

/** Compares two column values the way Postgres would for the types used here: timestamps as instants, everything else as text. */
function compare(a: unknown, b: unknown): number {
  const aMs = typeof a === "string" ? Date.parse(a) : NaN;
  const bMs = typeof b === "string" ? Date.parse(b) : NaN;
  if (!Number.isNaN(aMs) && !Number.isNaN(bMs)) return aMs - bMs;
  return String(a).localeCompare(String(b));
}

/** One parsed `col.op.value` term of a PostgREST .or() string, e.g. `end.gt.2026-…` or `end.is.null`. */
function orTermMatches(row: Row, term: string): boolean {
  const [column, op, ...rest] = term.split(".");
  const value = rest.join(".");
  const cell = row[column];
  switch (op) {
    case "is":
      return value === "null" ? cell === null || cell === undefined : String(cell) === value;
    case "eq":
      return String(cell) === value;
    case "gt":
      return cell !== null && cell !== undefined && compare(cell, value) > 0;
    case "lt":
      return cell !== null && cell !== undefined && compare(cell, value) < 0;
    default:
      throw new Error(`fake .or(): unsupported operator "${op}"`);
  }
}

/** A chainable stand-in for supabase-js's query builder over one table: filters, then select/update on await. */
class FakeQuery implements PromiseLike<{ data: unknown; error: { message: string } | null; count?: number | null }> {
  private filters: ((row: Row) => boolean)[] = [];
  private mode: "select" | "update" = "select";
  private values: Row = {};
  private head = false;
  private limitN: number | null = null;
  private orderBy: { column: string; ascending: boolean } | null = null;
  private single: "maybe" | "one" | null = null;

  private readonly table: string;

  constructor(table: string) {
    this.table = table;
  }

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    this.head = Boolean(options?.head);
    return this;
  }
  update(values: Row) {
    this.mode = "update";
    this.values = values;
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  neq(column: string, value: unknown) {
    this.filters.push((row) => row[column] !== value);
    return this;
  }
  is(column: string, value: null) {
    this.filters.push((row) => (row[column] ?? null) === value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  lt(column: string, value: unknown) {
    this.filters.push((row) => compare(row[column], value) < 0);
    return this;
  }
  lte(column: string, value: unknown) {
    this.filters.push((row) => compare(row[column], value) <= 0);
    return this;
  }
  gt(column: string, value: unknown) {
    this.filters.push((row) => compare(row[column], value) > 0);
    return this;
  }
  or(expression: string) {
    const terms = expression.split(",");
    this.filters.push((row) => terms.some((term) => orTermMatches(row, term)));
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.orderBy = { column, ascending: options?.ascending ?? true };
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }
  returns() {
    return this;
  }
  maybeSingle() {
    this.single = "maybe";
    return this;
  }

  /** Runs the query against the fake database. */
  private run(): { data: unknown; error: { message: string } | null; count?: number | null } {
    const db = currentDb();
    const rows = db.tables[this.table] ?? [];
    const matched = rows.filter((row) => this.filters.every((filter) => filter(row)));

    if (this.mode === "update") {
      const failure = db.failUpdate[this.table];
      if (failure) return { data: null, error: { message: failure } };
      for (const row of matched) Object.assign(row, this.values);
      db.writes.push({ table: this.table, values: this.values, matched: matched.length });
      return { data: null, error: null };
    }

    let result = [...matched];
    if (this.orderBy) {
      const { column, ascending } = this.orderBy;
      result.sort((a, b) => (ascending ? 1 : -1) * compare(a[column], b[column]));
    }
    if (this.limitN !== null) result = result.slice(0, this.limitN);
    if (this.head) return { data: null, error: null, count: matched.length };
    if (this.single) {
      if (result.length > 1) return { data: null, error: { message: "more than one row" } };
      return { data: result[0] ? { ...result[0] } : null, error: null };
    }
    return { data: result.map((row) => ({ ...row })), error: null };
  }

  then<T1 = { data: unknown; error: { message: string } | null; count?: number | null }, T2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { message: string } | null; count?: number | null }) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve().then(() => this.run()).then(onfulfilled, onrejected);
  }
}

/** The fake database of the running test. */
function currentDb(): FakeDb {
  if (!fake.db) throw new Error("fake database not set up");
  return fake.db;
}

/** What createClient returns: table queries, auth.getUser (token = user id) and auth.admin.updateUserById. */
function makeFakeClient() {
  return {
    from: (table: string) => new FakeQuery(table),
    rpc: async () => ({ data: true, error: null }),
    auth: {
      getUser: async (token: string) =>
        currentDb().authUsers.has(token)
          ? { data: { user: { id: token } }, error: null }
          : { data: { user: null }, error: { message: "invalid token" } },
      admin: {
        updateUserById: async (userId: string, attrs: Row) => {
          currentDb().authUpdates.push({ userId, attrs });
          return { data: { user: { id: userId } }, error: null };
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Test world
// ---------------------------------------------------------------------------

/** Readable fixed UUIDs (the Functions refuse anything that isn't one). */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const COSTUMER_1 = id(1);
const COSTUMER_2 = id(2);
const DEPT_A = id(11); // Hjemmeafdeling of the admin/user/receptionist callers
const DEPT_B = id(12); // granted to the admin (user_departments)
const DEPT_D = id(13); // same costumer, not one of the admin's departments
const DEPT_X = id(21); // another costumer

const SYSADM = id(101);
const ADMIN_A = id(102); // admin, home A + grant B
const USER_A = id(103);
const RECEPTIONIST_A = id(104);
const ADMIN_D = id(105); // keeps department D from being "admin-less"
const ADMIN_B = id(106); // a second admin in B, so demoting/archiving one isn't the last
const SECOND_SYSADM = id(107);

const TARGET_A = id(201);
const TARGET_B = id(202);
const TARGET_D = id(203);
const TARGET_X = id(204);
/** A sysadm whose department_id/costumer_id are a leftover scope pointer into the admin's own department. */
const TARGET_SYSADM = id(205);

const VEHICLE_A = id(301);
const VEHICLE_D = id(302);
const VEHICLE_X = id(303);

/** A profile row with the defaults the Functions read. */
function profile(userId: string, role: string, departmentId: string | null, costumerId: string | null, extra: Row = {}): Row {
  return { user_id: userId, role, department_id: departmentId, costumer_id: costumerId, deleted_at: null, email: `${userId}@example.test`, ...extra };
}

/** Builds a fresh fake database: two costumers, four departments, the callers and targets above, three vehicles. */
function seed(): FakeDb {
  const users = [
    profile(SYSADM, "sysadm", null, null),
    profile(SECOND_SYSADM, "sysadm", null, null),
    profile(ADMIN_A, "admin", DEPT_A, COSTUMER_1),
    profile(USER_A, "user", DEPT_A, COSTUMER_1),
    profile(RECEPTIONIST_A, "receptionist", DEPT_A, COSTUMER_1),
    profile(ADMIN_D, "admin", DEPT_D, COSTUMER_1),
    profile(ADMIN_B, "admin", DEPT_B, COSTUMER_1),
    profile(TARGET_A, "user", DEPT_A, COSTUMER_1),
    profile(TARGET_B, "user", DEPT_B, COSTUMER_1),
    profile(TARGET_D, "user", DEPT_D, COSTUMER_1),
    profile(TARGET_X, "user", DEPT_X, COSTUMER_2),
    profile(TARGET_SYSADM, "sysadm", DEPT_A, COSTUMER_1),
  ];
  return {
    tables: {
      user_profiles: users,
      user_departments: [{ user_id: ADMIN_A, department_id: DEPT_B }],
      costumers: [
        { costumer_id: COSTUMER_1, deactivated_at: null },
        { costumer_id: COSTUMER_2, deactivated_at: null },
      ],
      departments: [
        { department_id: DEPT_A, costumer_id: COSTUMER_1, name: "A" },
        { department_id: DEPT_B, costumer_id: COSTUMER_1, name: "B" },
        { department_id: DEPT_D, costumer_id: COSTUMER_1, name: "D" },
        { department_id: DEPT_X, costumer_id: COSTUMER_2, name: "X" },
      ],
      vehicle_profiles: [
        { vehicle_id: VEHICLE_A, costumer_id: COSTUMER_1, blocked_at: null },
        { vehicle_id: VEHICLE_D, costumer_id: COSTUMER_1, blocked_at: null },
        { vehicle_id: VEHICLE_X, costumer_id: COSTUMER_2, blocked_at: null },
      ],
      vehicle_departments: [
        { vehicle_id: VEHICLE_A, department_id: DEPT_A },
        { vehicle_id: VEHICLE_D, department_id: DEPT_D },
        { vehicle_id: VEHICLE_X, department_id: DEPT_X },
      ],
      vehicle_signals: [],
      bookings: [],
    },
    authUsers: new Set(users.map((row) => row.user_id as string)),
    authUpdates: [],
    writes: [],
    failUpdate: {},
  };
}

/** A POST to a Function as `callerId` (bearer token = user id in the fake). */
function post(callerId: string | null, body: unknown): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (callerId) headers.authorization = `Bearer ${callerId}`;
  return new Request("http://localhost/.netlify/functions/test", { method: "POST", headers, body: JSON.stringify(body) });
}

/** A row of a table in the fake database. */
function rowOf(table: string, column: string, value: unknown): Row {
  const row = currentDb().tables[table].find((r) => r[column] === value);
  if (!row) throw new Error(`no ${table} row with ${column}=${String(value)}`);
  return row;
}

/** Adds a booking on `vehicleId` that started 10 minutes ago and ends in 50. */
function addCurrentBooking(vehicleId: string, extra: Row): void {
  const now = Date.now();
  currentDb().tables.bookings.push({
    booking_id: id(400 + currentDb().tables.bookings.length),
    vehicle_id: vehicleId,
    start: new Date(now - 10 * 60_000).toISOString(),
    end: new Date(now + 50 * 60_000).toISOString(),
    user_id: null,
    is_guest: false,
    department_id: DEPT_A,
    ...extra,
  });
}

beforeEach(() => {
  process.env.SUPABASE_URL = "http://fake.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-service-role";
  process.env.VITE_SUPABASE_ANON_KEY = "fake-anon";
  fake.db = seed();
  vi.mocked(sendAndRecordLock).mockClear();
});

// ---------------------------------------------------------------------------
// delete-user / unblock-user
// ---------------------------------------------------------------------------

/** Caller × target → expected status, shared by delete-user (archive) and unblock-user (restore): the two use the same scope rule. */
const manageUserMatrix: [callerName: string, targetName: string, status: number, caller: string, target: string][] = [
  ["sysadm", "user in A", 200, SYSADM, TARGET_A],
  ["sysadm", "user in D", 200, SYSADM, TARGET_D],
  ["sysadm", "user of another costumer", 200, SYSADM, TARGET_X],
  ["admin (A + grant B)", "user in home department A", 200, ADMIN_A, TARGET_A],
  ["admin (A + grant B)", "user in granted department B", 200, ADMIN_A, TARGET_B],
  ["admin (A + grant B)", "user in D (same costumer, not own)", 403, ADMIN_A, TARGET_D],
  ["admin (A + grant B)", "user of another costumer", 403, ADMIN_A, TARGET_X],
  ["admin (A + grant B)", "sysadm with a leftover pointer to A", 403, ADMIN_A, TARGET_SYSADM],
  ["sysadm", "another sysadm", 200, SYSADM, TARGET_SYSADM],
  ["admin (A + grant B)", "sysadm without a department", 403, ADMIN_A, SECOND_SYSADM],
  ["user", "user in A", 403, USER_A, TARGET_A],
  ["receptionist", "user in A", 403, RECEPTIONIST_A, TARGET_A],
];

describe("delete-user permissions", () => {
  it.each(manageUserMatrix)("%s archiving %s → %i", async (_callerName, _targetName, status, caller, target) => {
    const res = await deleteUser(post(caller, { userId: target }));
    expect(res.status).toBe(status);
    const archived = rowOf("user_profiles", "user_id", target).deleted_at !== null;
    expect(archived).toBe(status === 200);
    // A refusal must not ban the login either.
    expect(currentDb().authUpdates.some((u) => u.userId === target)).toBe(status === 200);
  });

  it("refuses a request without a login (401) and an archived admin (403)", async () => {
    expect((await deleteUser(post(null, { userId: TARGET_A }))).status).toBe(401);
    rowOf("user_profiles", "user_id", ADMIN_A).deleted_at = "2026-12-01T00:00:00Z";
    expect((await deleteUser(post(ADMIN_A, { userId: TARGET_A }))).status).toBe(403);
  });

  it("refuses an admin whose costumer is deactivated", async () => {
    rowOf("costumers", "costumer_id", COSTUMER_1).deactivated_at = "2026-12-01T00:00:00Z";
    expect((await deleteUser(post(ADMIN_A, { userId: TARGET_A }))).status).toBe(403);
    expect(rowOf("user_profiles", "user_id", TARGET_A).deleted_at).toBeNull();
  });

  it("refuses to archive the last admin of a department (409), but not one with a colleague", async () => {
    expect((await deleteUser(post(SYSADM, { userId: ADMIN_D }))).status).toBe(409);
    currentDb().tables.user_profiles.push(profile(id(108), "admin", DEPT_D, COSTUMER_1));
    expect((await deleteUser(post(SYSADM, { userId: ADMIN_D }))).status).toBe(200);
  });

  it("counts an admin with a grant for the department, unless that admin is blocked", async () => {
    // ADMIN_B is B's only home admin, but ADMIN_A has a grant for B.
    rowOf("user_profiles", "user_id", ADMIN_A).deleted_at = "2026-12-01T00:00:00Z";
    const refused = await deleteUser(post(SYSADM, { userId: ADMIN_B }));
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toBe("Kan ikke blokere den sidste administrator i B.");
    rowOf("user_profiles", "user_id", ADMIN_A).deleted_at = null;
    expect((await deleteUser(post(ADMIN_A, { userId: ADMIN_B }))).status).toBe(200);
  });

  it("doesn't count a granted user who isn't an admin", async () => {
    currentDb().tables.user_departments.push({ user_id: USER_A, department_id: DEPT_D });
    expect((await deleteUser(post(SYSADM, { userId: ADMIN_D }))).status).toBe(409);
  });

  it("also protects a department the admin only covers by grant", async () => {
    // A has a second home admin, but only ADMIN_A (by grant) administers B once ADMIN_B is blocked.
    currentDb().tables.user_profiles.push(profile(id(109), "admin", DEPT_A, COSTUMER_1));
    rowOf("user_profiles", "user_id", ADMIN_B).deleted_at = "2026-12-01T00:00:00Z";
    expect((await deleteUser(post(SYSADM, { userId: ADMIN_A }))).status).toBe(409);
  });

  it("refuses to archive the last sysadm", async () => {
    // Archive the other two sysadm rows first, so SYSADM is the only one left.
    rowOf("user_profiles", "user_id", SECOND_SYSADM).deleted_at = "2026-12-01T00:00:00Z";
    rowOf("user_profiles", "user_id", TARGET_SYSADM).deleted_at = "2026-12-01T00:00:00Z";
    expect((await deleteUser(post(SYSADM, { userId: SYSADM }))).status).toBe(409);
  });
});

describe("unblock-user permissions", () => {
  beforeEach(() => {
    for (const row of currentDb().tables.user_profiles) {
      if ([TARGET_A, TARGET_B, TARGET_D, TARGET_X, TARGET_SYSADM, SECOND_SYSADM].includes(row.user_id as string)) row.deleted_at = "2026-12-01T00:00:00Z";
    }
  });

  it.each(manageUserMatrix)("%s restoring %s → %i", async (_callerName, _targetName, status, caller, target) => {
    const res = await unblockUser(post(caller, { userId: target }));
    expect(res.status).toBe(status);
    const restored = rowOf("user_profiles", "user_id", target).deleted_at === null;
    expect(restored).toBe(status === 200);
    expect(currentDb().authUpdates.some((u) => u.userId === target)).toBe(status === 200);
  });
});

// ---------------------------------------------------------------------------
// update-user
// ---------------------------------------------------------------------------

describe("update-user permissions", () => {
  /** The smallest valid update: keep the target's own email, change the name. */
  const rename = (target: string) => ({ userId: target, email: `${target}@example.test`, full_name: "Nyt navn" });

  it.each(manageUserMatrix)("%s editing %s → %i", async (_callerName, _targetName, status, caller, target) => {
    const res = await updateUser(post(caller, rename(target)));
    expect(res.status).toBe(status);
    expect(rowOf("user_profiles", "user_id", target).full_name === "Nyt navn").toBe(status === 200);
  });

  it("lets an admin edit their own profile", async () => {
    expect((await updateUser(post(ADMIN_A, rename(ADMIN_A)))).status).toBe(200);
  });

  it("lets an admin move a user only into one of their own departments", async () => {
    const toB = await updateUser(post(ADMIN_A, { ...rename(TARGET_A), departmentId: DEPT_B }));
    expect(toB.status).toBe(200);
    expect(rowOf("user_profiles", "user_id", TARGET_A).department_id).toBe(DEPT_B);

    const toD = await updateUser(post(ADMIN_A, { ...rename(TARGET_A), departmentId: DEPT_D }));
    expect(toD.status).toBe(403);
    const toX = await updateUser(post(ADMIN_A, { ...rename(TARGET_A), departmentId: DEPT_X }));
    expect(toX.status).toBe(400);
    expect(rowOf("user_profiles", "user_id", TARGET_A).department_id).toBe(DEPT_B);
  });

  it("never lets anyone promote to sysadm", async () => {
    expect((await updateUser(post(ADMIN_A, { ...rename(TARGET_A), role: "sysadm" }))).status).toBe(400);
    expect((await updateUser(post(SYSADM, { ...rename(TARGET_A), role: "sysadm" }))).status).toBe(400);
    expect(rowOf("user_profiles", "user_id", TARGET_A).role).toBe("user");
  });

  it("refuses to demote a department's last admin, before touching the login email (M20)", async () => {
    const res = await updateUser(post(SYSADM, { userId: ADMIN_D, email: "new-address@example.test", role: "user" }));
    expect(res.status).toBe(409);
    expect(currentDb().authUpdates).toEqual([]);
    expect(rowOf("user_profiles", "user_id", ADMIN_D).role).toBe("admin");
  });

  it("demotes a department's only home admin when another admin has a grant for it", async () => {
    const res = await updateUser(post(ADMIN_A, { ...rename(ADMIN_B), role: "user" }));
    expect(res.status).toBe(200);
    expect(rowOf("user_profiles", "user_id", ADMIN_B).role).toBe("user");
  });

  it("changes the login email only when allowed, and undoes it if the profile write fails", async () => {
    // A refused admin changes nothing in auth.users.
    await updateUser(post(ADMIN_A, { userId: TARGET_D, email: "taken-over@example.test" }));
    expect(currentDb().authUpdates).toEqual([]);

    currentDb().failUpdate.user_profiles = "boom";
    const res = await updateUser(post(ADMIN_A, { userId: TARGET_A, email: "changed@example.test" }));
    expect(res.status).toBe(500);
    expect(currentDb().authUpdates.map((u) => u.attrs.email)).toEqual(["changed@example.test", `${TARGET_A}@example.test`]);
  });
});

// ---------------------------------------------------------------------------
// set-vehicle-lock
// ---------------------------------------------------------------------------

describe("set-vehicle-lock permissions", () => {
  /** Lås op request. */
  const unlock = (vehicleId: string, extra: Row = {}) => ({ vehicleId, locked: false, ...extra });

  it.each([
    ["sysadm", "vehicle in A", 200, SYSADM, VEHICLE_A],
    ["sysadm", "vehicle of another costumer", 200, SYSADM, VEHICLE_X],
    ["admin (A + grant B)", "vehicle in A", 200, ADMIN_A, VEHICLE_A],
    ["admin (A + grant B)", "vehicle in D (same costumer, not own)", 403, ADMIN_A, VEHICLE_D],
    ["admin (A + grant B)", "vehicle of another costumer", 403, ADMIN_A, VEHICLE_X],
    ["user without a booking", "vehicle in A", 403, USER_A, VEHICLE_A],
    ["receptionist without a drop-in", "vehicle in A", 403, RECEPTIONIST_A, VEHICLE_A],
  ])("%s unlocking %s → %i", async (_name, _vehicleName, status, caller, vehicle) => {
    const res = await setVehicleLock(post(caller, unlock(vehicle)));
    expect(res.status).toBe(status);
    expect(vi.mocked(sendAndRecordLock).mock.calls.length).toBe(status === 200 ? 1 : 0);
  });

  it("lets a user unlock during their own current booking, not someone else's", async () => {
    addCurrentBooking(VEHICLE_A, { user_id: TARGET_A });
    expect((await setVehicleLock(post(USER_A, unlock(VEHICLE_A)))).status).toBe(403);

    fake.db = seed();
    addCurrentBooking(VEHICLE_A, { user_id: USER_A });
    expect((await setVehicleLock(post(USER_A, unlock(VEHICLE_A)))).status).toBe(200);
  });

  it("refuses a user's booking that has not started yet", async () => {
    const now = Date.now();
    currentDb().tables.bookings.push({
      booking_id: id(499),
      vehicle_id: VEHICLE_A,
      start: new Date(now + 60 * 60_000).toISOString(),
      end: new Date(now + 120 * 60_000).toISOString(),
      user_id: USER_A,
      is_guest: false,
      department_id: DEPT_A,
    });
    expect((await setVehicleLock(post(USER_A, unlock(VEHICLE_A)))).status).toBe(403);
  });

  it("forces a user's command to match `locked` (no unlock disguised as a lock)", async () => {
    addCurrentBooking(VEHICLE_A, { user_id: USER_A });
    const res = await setVehicleLock(post(USER_A, { vehicleId: VEHICLE_A, locked: true, command: "start" }));
    expect(res.status).toBe(200);
    expect(vi.mocked(sendAndRecordLock).mock.calls[0][1].command).toBe("stop");
  });

  it("lets a receptionist act only on a drop-in booking of their own department", async () => {
    addCurrentBooking(VEHICLE_A, { user_id: USER_A, is_guest: false });
    expect((await setVehicleLock(post(RECEPTIONIST_A, unlock(VEHICLE_A)))).status).toBe(403);

    fake.db = seed();
    addCurrentBooking(VEHICLE_A, { is_guest: true, department_id: DEPT_D });
    expect((await setVehicleLock(post(RECEPTIONIST_A, unlock(VEHICLE_A)))).status).toBe(403);

    fake.db = seed();
    addCurrentBooking(VEHICLE_A, { is_guest: true, department_id: DEPT_A });
    expect((await setVehicleLock(post(RECEPTIONIST_A, unlock(VEHICLE_A)))).status).toBe(200);
  });

  it("refuses a booking on another costumer's vehicle even if one exists", async () => {
    addCurrentBooking(VEHICLE_X, { user_id: USER_A });
    expect((await setVehicleLock(post(USER_A, unlock(VEHICLE_X)))).status).toBe(403);
  });

  it("keeps a blocked vehicle locked: only an admin's explicit Frigiv (command start) unlocks it", async () => {
    rowOf("vehicle_profiles", "vehicle_id", VEHICLE_A).blocked_at = "2026-12-01T00:00:00Z";
    addCurrentBooking(VEHICLE_A, { user_id: USER_A });
    expect((await setVehicleLock(post(USER_A, unlock(VEHICLE_A)))).status).toBe(403);
    expect((await setVehicleLock(post(ADMIN_A, unlock(VEHICLE_A)))).status).toBe(403);
    expect((await setVehicleLock(post(ADMIN_A, { vehicleId: VEHICLE_A, locked: true, command: "start" }))).status).toBe(200);
  });

  it("refuses an archived caller whose token is still valid", async () => {
    addCurrentBooking(VEHICLE_A, { user_id: USER_A });
    rowOf("user_profiles", "user_id", USER_A).deleted_at = "2026-12-01T00:00:00Z";
    expect((await setVehicleLock(post(USER_A, unlock(VEHICLE_A)))).status).toBe(403);
  });

  it("refuses a caller whose costumer is deactivated", async () => {
    addCurrentBooking(VEHICLE_A, { user_id: USER_A });
    rowOf("costumers", "costumer_id", COSTUMER_1).deactivated_at = "2026-12-01T00:00:00Z";
    expect((await setVehicleLock(post(USER_A, unlock(VEHICLE_A)))).status).toBe(403);
    expect(vi.mocked(sendAndRecordLock)).not.toHaveBeenCalled();
  });
});
