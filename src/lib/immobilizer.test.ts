// Tests for immobilizer.ts's Startspærre status text.
import { describe, expect, it } from "vitest";
import { immobilizerIcon, immobilizerStatusText } from "./immobilizer";

describe("immobilizerStatusText", () => {
  const now = "2026-12-23T12:00:00Z";

  it("says active/inactive with the Danish time of the command", () => {
    expect(immobilizerStatusText(true, "2026-12-23T09:05:00Z", now)).toBe("Startspærre aktiv · kl. 10:05");
    expect(immobilizerStatusText(false, "2026-12-23T09:05:00Z", now)).toBe("Startspærre inaktiv · kl. 10:05");
  });

  it("leaves the time out when unknown", () => {
    expect(immobilizerStatusText(true, null, now)).toBe("Startspærre aktiv");
  });

  it("says there is no data when no command is on record", () => {
    expect(immobilizerStatusText(null, null, now)).toBe("Startspærre: ingen data endnu");
  });
});

describe("immobilizerIcon", () => {
  it("hides the icon when on, grey when off, red without data", () => {
    expect(immobilizerIcon(true)).toBe("hidden");
    expect(immobilizerIcon(false)).toBe("grey");
    expect(immobilizerIcon(null)).toBe("red");
    expect(immobilizerIcon(undefined)).toBe("red");
  });
});
