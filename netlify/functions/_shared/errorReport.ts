// Error alerts to support (2026-12-05). When something goes wrong inside
// FLEETii, support gets an email so they can judge whether real error
// handling is needed. The 2026-12-02 trigger: production's password-reset
// mails had silently stopped working, and support only heard about it from
// an admin.
//
// What gets reported:
//   * every sendMail failure (mailer.ts calls reportError),
//   * every Netlify Function that throws or answers with a 5xx
//     (withErrorReporting wraps each Function's default export),
//   * errors seen in the browser, via report-client-error.mts.
// 4xx answers (validation, forbidden, not found) are expected user errors and
// are NOT reported.
//
// Delivery is plain email through the same SMTP as every other FLEETii mail,
// to SUPPORT_ALERT_EMAIL (unset = log only, e.g. local dev). Accepted
// limitation (user decision): when SMTP itself is broken the alert can't be
// sent either; it is still in the Netlify function log.
//
// Throttle: at most one email per error type (fingerprint) per hour, decided
// atomically by public.claim_error_alert() (supabase/error_alerts.sql). The
// next email says how many identical errors were swallowed in between.
import { AsyncLocalStorage } from "node:async_hooks";
import { getAdminClient } from "./adminClient.js";
import { json } from "./http.js";
import { escapeHtml, sendMailUnreported } from "./mailer.js";
import { siteUrl } from "./siteUrl.js";
import { formatDanishDateTime } from "../../../src/lib/time.js";

/** One error to report. `source` names where it happened ("mail", a Function's name, "client:…"); `context` is any extra detail worth seeing in the email (never secrets). */
export type ErrorReport = {
  source: string;
  message: string;
  context?: Record<string, unknown>;
  /** The logged-in user who hit the error, when known. */
  userEmail?: string | null;
};

/** How long one fingerprint stays quiet after its email. */
const THROTTLE_WINDOW = "1 hour";

/**
 * At most this many server-side alert emails per hour in all, whatever the
 * error types (public.claim_error_budget under SERVER_GLOBAL_KEY). The
 * per-type throttle can't stop a flood of errors that each look new to it,
 * e.g. a message carrying a different value every time (code review M2).
 */
const SERVER_GLOBAL_PER_HOUR = 30;
const SERVER_GLOBAL_KEY = "server|global";

/**
 * Per-request state, so one failure doesn't produce two emails: when a
 * Function's sendMail fails (reported as "mail") and the Function then
 * answers 500, withErrorReporting sees `reported` and skips its own report.
 */
const requestState = new AsyncLocalStorage<{ reported: boolean }>();

/** True while an alert email is being sent, so a failure of THAT send is only logged, never reported again (no loop). */
let sendingAlert = false;

/**
 * The throttle key for an error: source plus the message with the parts that
 * change from one occurrence to the next (quoted values, UUIDs, numbers)
 * blanked out, so "booking 123 failed" and "booking 456 failed" count as the
 * same error type, and so does Postgres' `invalid input syntax for type
 * uuid: "<any text>"`.
 */
export function fingerprintFor(source: string, message: string): string {
  const normalised = message
    .replace(/"[^"]*"/g, '"<v>"')
    .replace(/'[^']*'/g, "'<v>'")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\d+/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  return `${source}|${normalised}`;
}

/** A readable name for the deploy the error came from, for the email subject. */
export function environmentName(url: string | null = siteUrl()): string {
  if (!url) return "lokal";
  if (url.includes("app.fleetii.dk")) return "produktion";
  if (url.includes("dev.fleetii.dk") || url.includes("staging")) return "staging";
  return url.replace(/^https?:\/\//, "");
}

/**
 * Asks the database whether this fingerprint may be emailed now. If the
 * database can't be asked (missing env, DB down), the answer is "send":
 * an extra email is better than a missing one.
 */
async function claimAlert(fingerprint: string, message: string): Promise<{ send: boolean; suppressed: number }> {
  const adminResult = getAdminClient();
  if (!adminResult.ok) return { send: true, suppressed: 0 };
  const { data, error } = await adminResult.admin.rpc("claim_error_alert", {
    p_fingerprint: fingerprint,
    p_message: message,
    p_window: THROTTLE_WINDOW,
  });
  if (error) {
    console.error("[errorReport] claim_error_alert failed, sending anyway:", error.message);
    return { send: true, suppressed: 0 };
  }
  const row = (Array.isArray(data) ? data[0] : data) as { send?: boolean; suppressed?: number } | null;
  return { send: row?.send !== false, suppressed: row?.suppressed ?? 0 };
}

/**
 * A shared budget: true for the first `limit` calls per hour for `key`, false
 * after that (public.claim_error_budget). Used as the global cap on browser
 * reports in report-client-error.mts. If the database can't be asked, the
 * answer is false: an open endpoint should fail closed.
 */
export async function claimErrorBudget(key: string, limit: number): Promise<boolean> {
  const adminResult = getAdminClient();
  if (!adminResult.ok) return false;
  const { data, error } = await adminResult.admin.rpc("claim_error_budget", { p_key: key, p_limit: limit, p_window: THROTTLE_WINDOW });
  if (error) {
    console.error("[errorReport] claim_error_budget failed:", error.message);
    return false;
  }
  return data === true;
}

/**
 * The global hourly cap on server-side alert emails (SERVER_GLOBAL_PER_HOUR).
 * Unlike claimErrorBudget this fails open, like claimAlert: if the database
 * can't be asked, the email goes.
 */
async function claimServerAlertBudget(): Promise<boolean> {
  const adminResult = getAdminClient();
  if (!adminResult.ok) return true;
  const { data, error } = await adminResult.admin.rpc("claim_error_budget", {
    p_key: SERVER_GLOBAL_KEY,
    p_limit: SERVER_GLOBAL_PER_HOUR,
    p_window: THROTTLE_WINDOW,
  });
  if (error) {
    console.error("[errorReport] claim_error_budget failed, sending anyway:", error.message);
    return true;
  }
  return data !== false;
}

// Input caps for report-client-error.mts, which anyone can call (kept here so they can be unit-tested).

/** A string field from the request body, trimmed and cut to `max` characters; anything else becomes "". */
export function cappedString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** The request body's `context` object, kept only if it serialises to at most `maxBytes`; otherwise a note that it was dropped. */
export function cappedContext(value: unknown, maxBytes = 4000): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const serialised = JSON.stringify(value);
  if (serialised.length > maxBytes) return { note: `context udeladt (${serialised.length} tegn)` };
  return value as Record<string, unknown>;
}

/** The alert email's HTML: when, where, what, plus the context as JSON. */
export function buildAlertHtml(report: ErrorReport, environment: string, suppressed: number, nowIso: string): string {
  const rows: [string, string][] = [
    ["Tidspunkt", `${formatDanishDateTime(nowIso)} (dansk tid) · ${nowIso} UTC`],
    ["Miljø", environment],
    ["Kilde", report.source],
    ["Fejl", report.message],
  ];
  if (report.userEmail) rows.push(["Bruger", report.userEmail]);
  if (suppressed > 0) rows.push(["Undertrykt", `${suppressed} lignende fejl siden sidste mail om denne fejltype`]);

  const table = rows
    .map(([label, value]) => `<tr><td style="padding:4px 12px 4px 0;vertical-align:top;font-weight:bold">${escapeHtml(label)}</td><td style="padding:4px 0">${escapeHtml(value)}</td></tr>`)
    .join("");
  const context =
    report.context && Object.keys(report.context).length > 0
      ? `<p style="margin:16px 0 4px;font-weight:bold">Detaljer</p><pre style="background:#f4f4f5;padding:8px;white-space:pre-wrap">${escapeHtml(JSON.stringify(report.context, null, 2))}</pre>`
      : "";
  return `<div style="font-family:sans-serif;font-size:14px"><p>FLEETii har registreret en intern fejl.</p><table>${table}</table>${context}<p style="color:#71717a;font-size:12px;margin-top:16px">Højst én mail pr. fejltype pr. time. Sendt automatisk af FLEETii (SUPPORT_ALERT_EMAIL).</p></div>`;
}

/**
 * Reports one error: always logs it, then (if SUPPORT_ALERT_EMAIL is set and
 * the throttle allows) emails support. Never throws and never rejects, so it
 * can be awaited anywhere without risking the request it's reporting on.
 */
export async function reportError(report: ErrorReport): Promise<void> {
  try {
    console.error(`[errorReport] ${report.source}: ${report.message}`, report.context ?? "");
    const state = requestState.getStore();
    if (state) state.reported = true;

    const recipient = process.env.SUPPORT_ALERT_EMAIL?.trim();
    if (!recipient || sendingAlert) return;

    const { send, suppressed } = await claimAlert(fingerprintFor(report.source, report.message), report.message);
    if (!send) return;
    if (!(await claimServerAlertBudget())) {
      console.error(`[errorReport] global cap of ${SERVER_GLOBAL_PER_HOUR} alerts per hour reached; not emailed.`);
      return;
    }

    const environment = environmentName();
    sendingAlert = true;
    try {
      const result = await sendMailUnreported({
        to: recipient,
        subject: `[FLEETii ${environment}] Fejl: ${report.source}`,
        html: buildAlertHtml(report, environment, suppressed, new Date().toISOString()),
      });
      if (!result.ok) console.error("[errorReport] alert email could not be sent:", result.error);
    } finally {
      sendingAlert = false;
    }
  } catch (error) {
    console.error("[errorReport] reporting itself failed:", error);
  }
}

/** Pulls `{ error: "…" }` (every Function's error shape) out of a Response without consuming it; falls back to the raw text. */
async function responseErrorText(res: Response): Promise<string> {
  try {
    const text = await res.clone().text();
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed?.error === "string" && parsed.error) return parsed.error;
    } catch {
      /* not JSON */
    }
    return text.slice(0, 1000) || "(tomt svar)";
  } catch {
    return "(svaret kunne ikke læses)";
  }
}

/**
 * Wraps a Netlify Function's handler so its failures reach support:
 *   * a thrown exception is reported and turned into a JSON 500
 *     ("Der opstod en intern fejl."), instead of Netlify's bare error page,
 *   * a Response with status >= 500 is reported with its `error` text,
 *     unless something in this request already reported (see requestState).
 * Everything else passes through untouched. Usage:
 *   export default withErrorReporting("create-user", async (req: Request) => { … });
 */
export function withErrorReporting<A extends unknown[]>(
  name: string,
  handler: (...args: A) => Response | Promise<Response>,
): (...args: A) => Promise<Response> {
  return (...args: A) =>
    requestState.run({ reported: false }, async () => {
      const req = args[0] instanceof Request ? args[0] : null;
      const where = req ? { method: req.method, path: new URL(req.url).pathname } : {};
      let res: Response;
      try {
        res = await handler(...args);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await reportError({
          source: name,
          message: `Uventet undtagelse: ${message}`,
          context: { ...where, stack: error instanceof Error ? error.stack?.split("\n").slice(0, 6).join("\n") : undefined },
        });
        return json({ error: "Der opstod en intern fejl." }, 500);
      }
      if (res.status >= 500 && !requestState.getStore()?.reported) {
        await reportError({ source: name, message: await responseErrorText(res), context: { ...where, status: res.status } });
      }
      return res;
    });
}
