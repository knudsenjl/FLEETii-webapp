// Tests for pageScope.ts: reading and writing a page's department choice in
// react-router's location.state.
import { describe, expect, it } from "vitest";
import { PAGE_SCOPE_KEY, copyPageScope, readPageScope, withPageScope } from "./pageScope";

describe("readPageScope", () => {
  it("returns null when nothing was stored", () => {
    expect(readPageScope(null)).toBeNull();
    expect(readPageScope(undefined)).toBeNull();
    expect(readPageScope("x")).toBeNull();
    expect(readPageScope({ formSnapshot: {} })).toBeNull();
  });

  it("reads a stored scope and normalises empty/odd values", () => {
    expect(readPageScope({ [PAGE_SCOPE_KEY]: { departmentId: "d1", costumerId: "", allGrants: "yes" } })).toEqual({
      departmentId: "d1",
      costumerId: null,
      allGrants: false,
    });
  });
});

describe("withPageScope", () => {
  it("keeps the page's own state fields", () => {
    const next = withPageScope({ formSnapshot: { a: 1 } }, { departmentId: "d2", costumerId: null, allGrants: false });
    expect(next.formSnapshot).toEqual({ a: 1 });
    expect(readPageScope(next)?.departmentId).toBe("d2");
  });

  it("treats a non-object state as empty", () => {
    const next = withPageScope(null, { departmentId: null, costumerId: "c1", allGrants: false });
    expect(Object.keys(next)).toEqual([PAGE_SCOPE_KEY]);
    expect(readPageScope(next)?.costumerId).toBe("c1");
  });
});

describe("copyPageScope", () => {
  it("keeps only the scope, including Alle mine afdelinger", () => {
    const state = withPageScope({ mapView: { zoom: 7 }, emailWarning: true }, { departmentId: null, costumerId: null, allGrants: true });
    const copy = copyPageScope(state);
    expect(Object.keys(copy)).toEqual([PAGE_SCOPE_KEY]);
    expect(readPageScope(copy)).toEqual({ departmentId: null, costumerId: null, allGrants: true });
  });

  it("returns an empty object when no scope was stored", () => {
    expect(copyPageScope(null)).toEqual({});
    expect(copyPageScope({ mapView: {} })).toEqual({});
  });
});
