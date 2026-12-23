// Tests for battery.ts's low-battery rule.
import { describe, expect, it } from "vitest";
import { isBatteryLow, LOW_BATTERY_VOLTS } from "./battery";

describe("isBatteryLow", () => {
  it("is low only below the limit", () => {
    expect(isBatteryLow(11.4)).toBe(true);
    expect(isBatteryLow(11.2)).toBe(true);
    expect(isBatteryLow(LOW_BATTERY_VOLTS)).toBe(false);
    expect(isBatteryLow(12.5)).toBe(false);
  });

  it("is not low without a reading", () => {
    expect(isBatteryLow(null)).toBe(false);
    expect(isBatteryLow(undefined)).toBe(false);
  });
});
