// Tests for serverAuth.ts's pure deactivation rule (requireUser() itself
// needs a live Supabase; the rule it applies is tested here).
import { describe, expect, it } from "vitest";
import { isBlockedByCostumerDeactivation } from "./serverAuth.js";

describe("isBlockedByCostumerDeactivation", () => {
  const deactivated = "2026-12-01T10:00:00Z";

  it("refuses every non-sysadm role of a deactivated costumer", () => {
    for (const role of ["user", "admin", "receptionist"]) {
      expect(isBlockedByCostumerDeactivation(role, deactivated)).toBe(true);
    }
  });

  it("lets a sysadm through, as is_sysadm() does in the database", () => {
    expect(isBlockedByCostumerDeactivation("sysadm", deactivated)).toBe(false);
  });

  it("lets everyone through while the costumer is active", () => {
    expect(isBlockedByCostumerDeactivation("admin", null)).toBe(false);
    expect(isBlockedByCostumerDeactivation("user", undefined)).toBe(false);
  });

  it("refuses a caller with an unknown role if the costumer is deactivated", () => {
    expect(isBlockedByCostumerDeactivation(null, deactivated)).toBe(true);
  });
});
