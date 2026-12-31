// Tests for the staging refresh's pure helpers (lib.mjs). The connection
// checks matter most: they are what stops a swapped secret from making the
// script write to production.
import { describe, expect, it } from "vitest";
import {
  PRODUCTION_REF,
  STAGING_REF,
  checkConnectionTarget,
  diffColumns,
  parseDryRun,
  parseSignalDays,
  quoteIdent,
  uuidArrayLiteral,
} from "./lib.mjs";
import { NOT_MIRRORED_VEHICLE_IDS, prepareSteps } from "./refresh-staging.mjs";

const stagingPooler = `postgresql://postgres.${STAGING_REF}:pw@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`;
const prodPooler = `postgresql://staging_refresh_reader.${PRODUCTION_REF}:pw@aws-0-eu-north-1.pooler.supabase.com:5432/postgres`;

describe("checkConnectionTarget", () => {
  it("accepts a pooler URL naming the expected project", () => {
    expect(checkConnectionTarget(stagingPooler, STAGING_REF, PRODUCTION_REF, "staging")).toContain(STAGING_REF);
  });

  it("accepts a direct URL naming the project in the host", () => {
    const direct = `postgresql://postgres:pw@db.${STAGING_REF}.supabase.co:5432/postgres`;
    expect(checkConnectionTarget(direct, STAGING_REF, PRODUCTION_REF, "staging")).toContain(STAGING_REF);
  });

  it("refuses the production URL where staging is expected (swapped secrets)", () => {
    expect(() => checkConnectionTarget(prodPooler, STAGING_REF, PRODUCTION_REF, "staging")).toThrow(/wrong project/);
  });

  it("refuses a URL naming neither project", () => {
    const other = "postgresql://postgres:pw@localhost:5432/postgres";
    expect(() => checkConnectionTarget(other, STAGING_REF, PRODUCTION_REF, "staging")).toThrow(/does not name/);
  });

  it("refuses a missing or malformed value", () => {
    expect(() => checkConnectionTarget("", STAGING_REF, PRODUCTION_REF, "staging")).toThrow(/missing/);
    expect(() => checkConnectionTarget("not a url", STAGING_REF, PRODUCTION_REF, "staging")).toThrow(/valid URL/);
    expect(() => checkConnectionTarget(`https://x.${STAGING_REF}.co`, STAGING_REF, PRODUCTION_REF, "staging")).toThrow(
      /postgresql:\/\//,
    );
  });

  it("removes sslmode so it can't override the explicit ssl option", () => {
    const cleaned = checkConnectionTarget(`${stagingPooler}?sslmode=require`, STAGING_REF, PRODUCTION_REF, "staging");
    expect(cleaned).not.toContain("sslmode");
  });
});

describe("parseSignalDays", () => {
  it("is null when empty (staging's own setting applies)", () => {
    expect(parseSignalDays(undefined)).toBeNull();
    expect(parseSignalDays("  ")).toBeNull();
  });

  it("reads a whole number in range", () => {
    expect(parseSignalDays("7")).toBe(7);
    expect(parseSignalDays(365)).toBe(365);
  });

  it("refuses anything else", () => {
    expect(() => parseSignalDays("0")).toThrow();
    expect(() => parseSignalDays("366")).toThrow();
    expect(() => parseSignalDays("1.5")).toThrow();
    expect(() => parseSignalDays("30; drop table x")).toThrow();
  });
});

describe("parseDryRun", () => {
  it("is a dry run unless told exactly false", () => {
    expect(parseDryRun(undefined)).toBe(true);
    expect(parseDryRun("true")).toBe(true);
    expect(parseDryRun("no")).toBe(true);
    expect(parseDryRun("false")).toBe(false);
    expect(parseDryRun(" FALSE ")).toBe(false);
  });
});

describe("diffColumns", () => {
  it("finds nothing when the lists match in any order", () => {
    expect(diffColumns({ t: ["a text", "b int"] }, { t: ["b int", "a text"] })).toEqual([]);
  });

  it("reports columns on one side only, and missing tables", () => {
    const problems = diffColumns({ t: ["a text", "b int"], u: ["x uuid"] }, { t: ["a text", "c int"] });
    expect(problems).toEqual(["t: only on production: b int", "t: only on staging: c int", "u: missing on staging"]);
  });

  it("treats a type change as a difference", () => {
    expect(diffColumns({ t: ["a text"] }, { t: ["a integer"] })).toHaveLength(2);
  });
});

describe("quoteIdent", () => {
  it("quotes and escapes", () => {
    expect(quoteIdent("name")).toBe('"name"');
    expect(quoteIdent('we"ird')).toBe('"we""ird"');
  });
});

describe("uuidArrayLiteral", () => {
  it("builds a uuid[] literal", () => {
    const id = "669ca0fa-d13d-4f29-8f75-79169c899887";
    expect(uuidArrayLiteral([id])).toBe(`'{${id}}'::uuid[]`);
    expect(uuidArrayLiteral([])).toBe("'{}'::uuid[]");
  });

  it("refuses anything that isn't a uuid", () => {
    expect(() => uuidArrayLiteral(["x'}'; drop table t; --"])).toThrow(/Not a uuid/);
  });
});

describe("NOT_MIRRORED_VEHICLE_IDS", () => {
  it("leaves the listed cars out of the mirrored cars", () => {
    const [, sql] = prepareSteps().find(([name]) => name === "mirrored cars");
    expect(NOT_MIRRORED_VEHICLE_IDS).toContain("0ed4a71c-58ee-4127-994c-3559c75d375a"); // EW86943
    expect(sql).toContain(`v.vehicle_id <> all(${uuidArrayLiteral(NOT_MIRRORED_VEHICLE_IDS)})`);
  });
});
