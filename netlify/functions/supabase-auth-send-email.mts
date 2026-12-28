// Netlify Function: Supabase Auth's "Send Email" hook (2026-12-22). With the
// hook switched on in a Supabase project (Authentication → Hooks → Send
// Email, HTTPS, this Function's URL), Supabase no longer sends its own auth
// mails (password reset, etc.) by SMTP; it POSTs them here, and this sends
// them through mailer.ts — so on staging the mail allow list applies
// (STAGING_MAIL_ALLOWLIST / STAGING_MAIL_CATCHALL). Why: staging will hold a
// copy of production, and a password-reset link must never reach a real
// user there (it would let them set a password and log in to staging).
// Switched on for the STAGING project only; production keeps Supabase's own
// SMTP sending.
//
// Security: every call must carry a valid Standard Webhooks signature made
// with SUPABASE_AUTH_HOOK_SECRET (the "v1,whsec_…" secret Supabase shows when
// the hook is configured; see _shared/standardWebhook.ts). No user login is
// involved — Supabase calls this before anyone is signed in.
//
// Answers per Supabase's hook contract: 200 {} when sent; otherwise
// {"error": {"http_code", "message"}} with Content-Type application/json.
// Supabase gives an HTTP hook 5 seconds in all.
import { buildAuthEmails, type SendEmailHookPayload } from "./_shared/authEmails.js";
import { isStandardWebhookValid } from "./_shared/standardWebhook.js";
import { sendMailUnreported } from "./_shared/mailer.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";

/** Supabase's error shape for hooks. */
function hookError(status: number, message: string): Response {
  return json({ error: { http_code: status, message } }, status);
}

const functionHandler = async (req: Request) => {
  if (req.method !== "POST") {
    return hookError(405, "Method not allowed");
  }

  const secretSetting = process.env.SUPABASE_AUTH_HOOK_SECRET;
  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  // An unsigned request can't be Supabase's: refuse it quietly (401, no
  // support alert) before looking at the configuration. Otherwise anyone could
  // POST here on a site without the secret and trigger a 500 + alert (code
  // review 2026-12-27, L11).
  if (!req.headers.get("webhook-signature")) {
    return hookError(401, "Ugyldig signatur.");
  }
  if (!secretSetting || !supabaseUrl) {
    // A signed delivery we can't check: a real server fault (missing
    // configuration), 500, reported to support.
    return hookError(500, "Serveren mangler SUPABASE_AUTH_HOOK_SECRET eller SUPABASE_URL.");
  }

  // The signature covers the exact raw text, so read it before parsing.
  const rawBody = await req.text();
  const signed = isStandardWebhookValid({
    secretSetting,
    id: req.headers.get("webhook-id"),
    timestamp: req.headers.get("webhook-timestamp"),
    signatureHeader: req.headers.get("webhook-signature"),
    body: rawBody,
  });
  if (!signed) {
    return hookError(401, "Ugyldig signatur.");
  }

  let payload: SendEmailHookPayload;
  try {
    payload = JSON.parse(rawBody) as SendEmailHookPayload;
  } catch {
    return hookError(400, "Ugyldig JSON.");
  }
  if (typeof payload?.user?.email !== "string" || typeof payload?.email_data?.email_action_type !== "string") {
    return hookError(400, "Mangler user.email eller email_data.email_action_type.");
  }

  // sendMailUnreported: a failure answers 500 below, which withErrorReporting
  // reports once — sendMail would report the same failure a second time.
  for (const mail of buildAuthEmails(payload, supabaseUrl)) {
    const result = await sendMailUnreported(mail);
    if (!result.ok) {
      return hookError(500, `Mailen kunne ikke sendes: ${result.error}`);
    }
  }
  return json({}, 200);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("supabase-auth-send-email", functionHandler);
