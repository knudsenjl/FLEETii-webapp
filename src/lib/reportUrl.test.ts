// Tests for reportUrl.ts: no secret from the address may reach a support report.
import { describe, expect, it } from "vitest";
import { reportablePageUrl } from "./reportUrl";

describe("reportablePageUrl", () => {
  it("drops a guest token in the fragment", () => {
    expect(reportablePageUrl("https://app.fleetii.dk/gaest#abc123secret")).toBe("https://app.fleetii.dk/gaest");
  });

  it("drops a recovery token and any query string", () => {
    expect(reportablePageUrl("https://app.fleetii.dk/?x=1#access_token=t&type=recovery")).toBe("https://app.fleetii.dk/");
  });

  it("keeps a plain address unchanged", () => {
    expect(reportablePageUrl("https://dev.fleetii.dk/booking-details/42")).toBe("https://dev.fleetii.dk/booking-details/42");
    expect(reportablePageUrl("")).toBe("");
  });
});
