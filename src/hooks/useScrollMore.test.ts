// Tests for useScrollMore's pure helpers: when the "Rul ned" button shows, and how far a tap scrolls.
import { describe, expect, it } from "vitest";
import { hasMoreBelow, pageStep } from "./useScrollMore";

describe("hasMoreBelow", () => {
  it("is true when content continues below the visible part", () => {
    expect(hasMoreBelow(1000, 0, 400)).toBe(true);
  });
  it("is false at the bottom, within the tolerance", () => {
    expect(hasMoreBelow(1000, 595, 400)).toBe(false);
  });
  it("is false when everything fits", () => {
    expect(hasMoreBelow(400, 0, 400)).toBe(false);
  });
});

describe("pageStep", () => {
  it("scrolls a little less than one screenful", () => {
    expect(pageStep(400)).toBe(340);
  });
  it("always scrolls at least 1 px", () => {
    expect(pageStep(0)).toBe(1);
  });
});
