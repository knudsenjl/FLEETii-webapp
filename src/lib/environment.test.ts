// Tests for environment.ts: isStagingSite (staging is recognised by the
// Supabase URL alone) and showsMissingTwoHireBadge.
import { describe, expect, it } from "vitest";
import { isStagingSite, showsMissingTwoHireBadge } from "./environment";

describe("isStagingSite", () => {
  it("is true only for the staging Supabase project", () => {
    expect(isStagingSite("https://owbbihnbocuczbdogzxv.supabase.co")).toBe(true);
    expect(isStagingSite("https://adjnqjziyblusrruqigt.supabase.co")).toBe(false);
  });

  it("is false for a missing or broken URL", () => {
    expect(isStagingSite("")).toBe(false);
    expect(isStagingSite("not a url")).toBe(false);
  });
});

describe("showsMissingTwoHireBadge", () => {
  it("never shows for a customer with 2hire credentials", () => {
    expect(showsMissingTwoHireBadge({ has_twohire_credentials: true, demo: true }, true)).toBe(false);
    expect(showsMissingTwoHireBadge({ has_twohire_credentials: true, demo: false }, false)).toBe(false);
  });

  it("shows for every customer without credentials on production", () => {
    expect(showsMissingTwoHireBadge({ has_twohire_credentials: false, demo: false }, false)).toBe(true);
    expect(showsMissingTwoHireBadge({ has_twohire_credentials: null }, false)).toBe(true);
  });

  it("shows only for demo customers on staging", () => {
    expect(showsMissingTwoHireBadge({ has_twohire_credentials: false, demo: true }, true)).toBe(true);
    expect(showsMissingTwoHireBadge({ has_twohire_credentials: false, demo: false }, true)).toBe(false);
    expect(showsMissingTwoHireBadge({ has_twohire_credentials: null, demo: null }, true)).toBe(false);
  });
});
