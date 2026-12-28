import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { findOwnDepartmentIds, findRequestedDepartment, scopeImportDepartment } from "./departmentLookup.js";

type Row = { department_id: string; name: string; costumer_id: string | null };

/** Minimal stand-in for the query-builder chains findRequestedDepartment uses (.eq filters, then .maybeSingle() or .limit().returns()). */
function fakeAdmin(rows: Row[]): SupabaseClient {
  const builder = (filtered: Row[]) => {
    const project = (r: Row) => ({ department_id: r.department_id, costumer_id: r.costumer_id });
    const chain = {
      select: () => chain,
      eq: (column: keyof Row, value: string) => builder(filtered.filter((r) => r[column] === value)),
      maybeSingle: async () => ({ data: filtered[0] ? project(filtered[0]) : null, error: null }),
      limit: (n: number) => ({ returns: async () => ({ data: filtered.slice(0, n).map(project), error: null }) }),
    };
    return chain;
  };
  return { from: () => builder(rows) } as unknown as SupabaseClient;
}

const rows: Row[] = [
  { department_id: "d-alpha-salg", name: "Salg", costumer_id: "alpha" },
  { department_id: "d-beta-salg", name: "Salg", costumer_id: "beta" },
  { department_id: "d-alpha-lager", name: "Lager", costumer_id: "alpha" },
];

describe("findRequestedDepartment", () => {
  it("resolves by id when one is given, regardless of name", async () => {
    const result = await findRequestedDepartment(fakeAdmin(rows), { departmentId: "d-beta-salg", departmentName: "Lager", costumerId: "alpha" });
    expect(result.department).toEqual({ department_id: "d-beta-salg", costumer_id: "beta" });
  });

  it("scopes a name lookup to the given costumer, so a name shared by two costumers still resolves", async () => {
    const result = await findRequestedDepartment(fakeAdmin(rows), { departmentId: null, departmentName: "Salg", costumerId: "beta" });
    expect(result.department).toEqual({ department_id: "d-beta-salg", costumer_id: "beta" });
  });

  it("treats a name matching several departments (no costumer to scope by) as not found, never picking one", async () => {
    const result = await findRequestedDepartment(fakeAdmin(rows), { departmentId: null, departmentName: "Salg", costumerId: null });
    expect(result.department).toBeNull();
  });

  it("resolves an unambiguous name without a costumer scope", async () => {
    const result = await findRequestedDepartment(fakeAdmin(rows), { departmentId: null, departmentName: "Lager", costumerId: null });
    expect(result.department).toEqual({ department_id: "d-alpha-lager", costumer_id: "alpha" });
  });

  it("returns null when neither id nor name is given", async () => {
    const result = await findRequestedDepartment(fakeAdmin(rows), { departmentId: null, departmentName: null, costumerId: "alpha" });
    expect(result.department).toBeNull();
  });
});

/** Stand-in for the user_departments lookup findOwnDepartmentIds makes: `grants` is the list of "userId departmentId" pairs that exist. */
function fakeGrants(grants: string[]): SupabaseClient {
  const chain = (filters: Record<string, string>) => ({
    select: () => chain(filters),
    eq: (column: string, value: string) => chain({ ...filters, [column]: value }),
    returns: async () => ({
      data: grants
        .map((pair) => pair.split(" "))
        .filter(([userId]) => userId === filters.user_id)
        .map(([, departmentId]) => ({ department_id: departmentId })),
      error: null,
    }),
  });
  return { from: () => chain({}) } as unknown as SupabaseClient;
}

describe("findOwnDepartmentIds (mirrors the DB's can_access_department())", () => {
  it("includes the home department even without a grant for it", async () => {
    const ids = await findOwnDepartmentIds(fakeGrants([]), { userId: "u", departmentId: "home" });
    expect([...ids]).toEqual(["home"]);
  });

  it("includes every granted department", async () => {
    const ids = await findOwnDepartmentIds(fakeGrants(["u home", "u other", "x foreign"]), { userId: "u", departmentId: "home" });
    expect(ids.has("other")).toBe(true);
    expect(ids.has("home")).toBe(true);
  });

  it("leaves out other users' departments", async () => {
    const ids = await findOwnDepartmentIds(fakeGrants(["x foreign"]), { userId: "u", departmentId: "home" });
    expect(ids.has("foreign")).toBe(false);
  });
});

describe("scopeImportDepartment", () => {
  const scope = { own: new Set(["home", "granted"]), home: "home" };

  it("lets a sysadm (no own set) keep whatever the row says, blank included", () => {
    expect(scopeImportDepartment("anything", "X", { own: null, home: null })).toEqual({ departmentId: "anything" });
    expect(scopeImportDepartment(null, null, { own: null, home: null })).toEqual({ departmentId: null });
  });

  it("puts a sysadm's blank row in the page's department when one was sent", () => {
    expect(scopeImportDepartment(null, null, { own: null, home: "chosen" })).toEqual({ departmentId: "chosen" });
    expect(scopeImportDepartment("other", "Anden", { own: null, home: "chosen" })).toEqual({ departmentId: "other" });
  });

  it("accepts an admin's own departments", () => {
    expect(scopeImportDepartment("home", "Hjem", scope)).toEqual({ departmentId: "home" });
    expect(scopeImportDepartment("granted", "Tildelt", scope)).toEqual({ departmentId: "granted" });
  });

  it("refuses another department of the costumer", () => {
    expect(scopeImportDepartment("other", "Anden", scope)).toEqual({ error: 'Afdeling "Anden": ikke en af dine afdelinger.' });
  });

  it("puts a blank Afdeling in the admin's Hjemmeafdeling, or refuses without one", () => {
    expect(scopeImportDepartment(null, null, scope)).toEqual({ departmentId: "home" });
    expect(scopeImportDepartment(null, null, { own: new Set(), home: null })).toEqual({ error: "Afdeling mangler." });
  });
});
