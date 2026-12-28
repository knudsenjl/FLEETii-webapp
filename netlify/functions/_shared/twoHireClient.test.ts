// Tests for twoHireClient.ts's host choice: only an explicit 2hire adaptor
// value picks a host; a missing, misspelled or mock value throws instead of
// falling back to 2hire's test system (code review 2026-12-27, M29).
import { afterEach, describe, expect, it } from "vitest";
import { getTwoHireBaseUrl } from "./twoHireClient.js";

const original = process.env.VITE_DATA_SOURCE;
afterEach(() => {
  if (original === undefined) delete process.env.VITE_DATA_SOURCE;
  else process.env.VITE_DATA_SOURCE = original;
});

describe("getTwoHireBaseUrl", () => {
  it("picks the real fleet or the test system only when told to", () => {
    process.env.VITE_DATA_SOURCE = "2hire-production-adaptor";
    expect(getTwoHireBaseUrl()).toBe("https://adapter.2hire.io");
    process.env.VITE_DATA_SOURCE = "2hire-test-adaptor";
    expect(getTwoHireBaseUrl()).toBe("https://test.adapter.2hire.io");
  });

  it("throws, with no fallback host, when the value is missing, misspelled or mock", () => {
    delete process.env.VITE_DATA_SOURCE;
    expect(() => getTwoHireBaseUrl()).toThrow(/VITE_DATA_SOURCE mangler/);
    process.env.VITE_DATA_SOURCE = "2hire-production-adapter";
    expect(() => getTwoHireBaseUrl()).toThrow(/er "2hire-production-adapter"/);
    process.env.VITE_DATA_SOURCE = "mockup-data";
    expect(() => getTwoHireBaseUrl()).toThrow(/ikke slået til/);
  });
});
