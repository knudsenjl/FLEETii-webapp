// Tests for iosFocusZoom's device detection.
import { describe, expect, it } from "vitest";
import { isIosDevice } from "./iosFocusZoom";

describe("isIosDevice", () => {
  it("detects iPhone", () => {
    expect(isIosDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", "iPhone", 5)).toBe(true);
  });
  it("detects iPadOS posing as a Mac", () => {
    expect(isIosDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 5)).toBe(true);
  });
  it("leaves a real Mac alone", () => {
    expect(isIosDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 0)).toBe(false);
  });
  it("leaves Android alone", () => {
    expect(isIosDevice("Mozilla/5.0 (Linux; Android 15; Pixel 9)", "Linux armv8l", 5)).toBe(false);
  });
});
