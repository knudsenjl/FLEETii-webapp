// Tests for pageTitle.ts.
import { describe, expect, it } from "vitest";
import { pageTitle } from "./pageTitle";

describe("pageTitle", () => {
  it("joins the screen name and the names with ' - '", () => {
    expect(pageTitle("Brugeradministration", "Alpha Group", "Region NORD")).toBe("Brugeradministration - Alpha Group - Region NORD");
  });

  it("leaves out missing or empty names", () => {
    expect(pageTitle("Kort over køretøjer", null, "", undefined, "—")).toBe("Kort over køretøjer");
    expect(pageTitle("Kort over køretøjer", undefined, "Alpha Group")).toBe("Kort over køretøjer - Alpha Group");
  });
});
