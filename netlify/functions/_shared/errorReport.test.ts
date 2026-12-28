// Tests for errorReport.ts: fingerprints group repeats of the same error,
// the environment name comes from the site URL, the alert email escapes its
// content, and withErrorReporting reports throws and 5xx answers but not 4xx
// ones (and never twice for one request). The mailer and Supabase are mocked,
// so nothing is sent.
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMailUnreported = vi.fn(async () => ({ ok: true as const }));
const rpc = vi.fn(async (name: string, _args?: unknown): Promise<{ data: unknown; error: null }> =>
  name === "claim_error_budget" ? { data: true, error: null } : { data: [{ send: true, suppressed: 0 }], error: null },
);

vi.mock("./mailer.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mailer.js")>()),
  sendMailUnreported,
}));
vi.mock("./adminClient.js", () => ({ getAdminClient: () => ({ ok: true, admin: { rpc } }) }));

const { buildAlertHtml, cappedContext, cappedString, environmentName, fingerprintFor, reportError, withErrorReporting } = await import("./errorReport.js");

beforeEach(() => {
  sendMailUnreported.mockClear();
  rpc.mockClear();
  process.env.SUPPORT_ALERT_EMAIL = "support@example.dk";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("fingerprintFor", () => {
  it("treats messages that differ only in numbers/UUIDs as one error type", () => {
    expect(fingerprintFor("x", "booking 123 failed")).toBe(fingerprintFor("x", "booking 456 failed"));
    expect(fingerprintFor("x", "user 0f8fad5b-d9cb-469f-a165-70867728950e")).toBe(
      fingerprintFor("x", "user 7c9e6679-7425-40de-944b-e07fc1f90ae7"),
    );
  });

  it("treats messages that differ only in a quoted value as one error type", () => {
    expect(fingerprintFor("x", 'invalid input syntax for type uuid: "abc"')).toBe(
      fingerprintFor("x", 'invalid input syntax for type uuid: "something else"'),
    );
    expect(fingerprintFor("x", "column 'a' missing")).toBe(fingerprintFor("x", "column 'b' missing"));
  });

  it("keeps different sources and messages apart", () => {
    expect(fingerprintFor("a", "boom")).not.toBe(fingerprintFor("b", "boom"));
    expect(fingerprintFor("a", "boom")).not.toBe(fingerprintFor("a", "bang"));
  });
});

describe("environmentName", () => {
  it("names the known deploys", () => {
    expect(environmentName("https://app.fleetii.dk")).toBe("produktion");
    expect(environmentName("https://dev.fleetii.dk")).toBe("staging");
    expect(environmentName(null)).toBe("lokal");
  });
});

describe("buildAlertHtml", () => {
  it("escapes the message and shows the suppressed count", () => {
    const html = buildAlertHtml({ source: "mail", message: "<script>x</script>" }, "staging", 3, "2026-12-05T10:00:00.000Z");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("3 lignende fejl");
  });
});

describe("reportError", () => {
  it("emails support when the throttle allows it", async () => {
    await reportError({ source: "mail", message: "535 auth failed" });
    expect(sendMailUnreported).toHaveBeenCalledTimes(1);
    expect(sendMailUnreported.mock.calls[0]).toMatchObject([{ to: "support@example.dk" }]);
  });

  it("stays quiet when the throttle says no", async () => {
    rpc.mockResolvedValueOnce({ data: [{ send: false, suppressed: 0 }], error: null });
    await reportError({ source: "mail", message: "535 auth failed" });
    expect(sendMailUnreported).not.toHaveBeenCalled();
  });

  it("stays quiet when the global hourly cap is used up", async () => {
    rpc.mockResolvedValueOnce({ data: [{ send: true, suppressed: 0 }], error: null });
    rpc.mockResolvedValueOnce({ data: false, error: null });
    await reportError({ source: "mail", message: "535 auth failed" });
    expect(rpc.mock.calls[1]).toMatchObject(["claim_error_budget", { p_key: "server|global" }]);
    expect(sendMailUnreported).not.toHaveBeenCalled();
  });

  it("only logs when SUPPORT_ALERT_EMAIL is unset", async () => {
    delete process.env.SUPPORT_ALERT_EMAIL;
    await reportError({ source: "mail", message: "x" });
    expect(rpc).not.toHaveBeenCalled();
    expect(sendMailUnreported).not.toHaveBeenCalled();
  });

  it("never rejects, even if sending blows up", async () => {
    sendMailUnreported.mockRejectedValueOnce(new Error("socket gone"));
    await expect(reportError({ source: "mail", message: "x" })).resolves.toBeUndefined();
  });
});

describe("withErrorReporting", () => {
  const req = () => new Request("https://dev.fleetii.dk/.netlify/functions/demo", { method: "POST" });

  it("reports a thrown exception and answers a JSON 500", async () => {
    const res = await withErrorReporting("demo", async (_req: Request) => {
      throw new Error("kaboom");
    })(req());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Der opstod en intern fejl." });
    expect(sendMailUnreported).toHaveBeenCalledTimes(1);
  });

  it("reports a 5xx answer with its error text", async () => {
    const res = await withErrorReporting("demo", async (_req: Request) => Response.json({ error: "db nede" }, { status: 502 }))(req());
    expect(res.status).toBe(502);
    expect(rpc.mock.calls[0]).toMatchObject(["claim_error_alert", { p_message: "db nede" }]);
  });

  it("does not report 4xx answers", async () => {
    await withErrorReporting("demo", async (_req: Request) => Response.json({ error: "forkert input" }, { status: 400 }))(req());
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not report a 5xx again when the request already reported (e.g. a failed mail)", async () => {
    await withErrorReporting("demo", async (_req: Request) => {
      await reportError({ source: "mail", message: "535" });
      return Response.json({ error: "mail fejlede" }, { status: 500 });
    })(req());
    expect(rpc.mock.calls.filter(([name]) => name === "claim_error_alert")).toHaveLength(1);
  });
});

describe("report-client-error input caps", () => {
  it("cuts strings and drops non-strings", () => {
    expect(cappedString("  abcdef  ", 3)).toBe("abc");
    expect(cappedString(42, 10)).toBe("");
  });

  it("drops an oversized or non-object context", () => {
    expect(cappedContext({ a: "x".repeat(5000) })).toEqual({ note: expect.stringContaining("udeladt") });
    expect(cappedContext(["a"])).toEqual({});
    expect(cappedContext({ a: 1 })).toEqual({ a: 1 });
  });
});
