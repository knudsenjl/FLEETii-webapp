// Tests for dataSourceMode.ts: only the three known values pass, and nothing
// (missing, empty, typo) is ever turned into a default (code review M29).
import { describe, expect, it } from "vitest";
import { dataSourceModeError, parseDataSourceMode } from "./dataSourceMode";

describe("parseDataSourceMode", () => {
  it("accepts the three known values", () => {
    expect(parseDataSourceMode("mockup-data")).toBe("mockup-data");
    expect(parseDataSourceMode("2hire-test-adaptor")).toBe("2hire-test-adaptor");
    expect(parseDataSourceMode("2hire-production-adaptor")).toBe("2hire-production-adaptor");
  });

  it("gives null, never a default, for a missing, empty or misspelled value", () => {
    expect(parseDataSourceMode(undefined)).toBeNull();
    expect(parseDataSourceMode("")).toBeNull();
    expect(parseDataSourceMode("2hire-production-adapter")).toBeNull();
    expect(parseDataSourceMode(" 2hire-test-adaptor")).toBeNull();
  });
});

describe("dataSourceModeError", () => {
  it("says whether the value is missing or wrong", () => {
    expect(dataSourceModeError(undefined)).toMatch(/^VITE_DATA_SOURCE mangler\./);
    expect(dataSourceModeError("prod")).toMatch(/^VITE_DATA_SOURCE er "prod"\./);
  });
});
