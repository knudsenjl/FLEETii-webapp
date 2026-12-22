// Tests for environment.ts's isStagingSite: staging is recognised by the
// Supabase URL alone.
import { describe, expect, it } from "vitest";
import { isStagingSite } from "./environment";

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
