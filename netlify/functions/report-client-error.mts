// Receives errors seen in the browser and passes them on to support via
// _shared/errorReport.ts (2026-12-05). Some failures never touch our own
// server code, so only the browser knows about them. Examples: the password-
// reset mail that Supabase Auth sends itself (LoginPage.tsx), page crashes
// (ErrorBoundary.tsx) and uncaught script errors (main.tsx). The browser
// side is src/lib/reportClientError.ts.
//
// No login is required, because the login page itself reports reset
// failures. That makes this endpoint open to anyone, so:
//   * every field is length-capped, and the source is always prefixed
//     "client:" (a caller can't pose as a server error),
//   * the per-error-type throttle in reportError applies as usual, and on top
//     of it all browser reports share one global budget
//     (CLIENT_GLOBAL_PER_HOUR via public.claim_error_budget), so a flood of
//     made-up messages costs at most that many emails per hour.
// If a valid session token is sent, the user's email is attached so support
// knows who hit it.
import { getAdminClient } from "./_shared/adminClient.js";
import { cappedContext, cappedString, claimErrorBudget, reportError } from "./_shared/errorReport.js";
import { json } from "./_shared/http.js";
import { reportablePageUrl } from "../../src/lib/reportUrl.js";

/** Throttle key shared by ALL browser reports: once it's used up for the hour, browser reports are only logged. */
const CLIENT_GLOBAL_FINGERPRINT = "client:__global";

/** How many browser reports per hour (all types together) may go on to reportError; the rest are only logged. */
const CLIENT_GLOBAL_PER_HOUR = 20;

/** The logged-in user's email from a bearer token, or null when there is none or it's invalid. */
async function callerEmail(req: Request): Promise<string | null> {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const adminResult = getAdminClient();
  if (!adminResult.ok) return null;
  const { data } = await adminResult.admin.auth.getUser(header.slice("Bearer ".length));
  return data.user?.email ?? null;
}

const functionHandler = async (req: Request) => {
  if (req.method !== "POST") {
    return json({ error: "Kun POST er tilladt." }, 405);
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const source = cappedString(body?.source, 60).replace(/[^\w:.-]/g, "") || "ukendt";
  const message = cappedString(body?.message, 1000);
  if (!message) {
    return json({ error: "message mangler." }, 400);
  }

  const context = {
    ...cappedContext(body?.context),
    // Stripped here too, so an older app version still sending the full
    // href (with a guest's #token) can't leak it into the alert or the log.
    side: reportablePageUrl(cappedString(body?.url, 300)),
    browser: cappedString(body?.userAgent, 300),
  };

  if (!process.env.SUPPORT_ALERT_EMAIL?.trim() || !(await claimErrorBudget(CLIENT_GLOBAL_FINGERPRINT, CLIENT_GLOBAL_PER_HOUR))) {
    // Alerts are off here, or the hour's browser-report budget is spent: only log it.
    console.error(`[report-client-error] client:${source}: ${message}`, context);
    return json({ ok: true });
  }

  await reportError({ source: `client:${source}`, message, context, userEmail: await callerEmail(req) });
  return json({ ok: true });
};

// Deliberately NOT wrapped in withErrorReporting: a failure while reporting
// a browser error must not turn into a server-error alert of its own.
export default functionHandler;
