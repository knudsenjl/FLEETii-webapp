// Shared outbound-email helper for Netlify Functions. Sends via plain SMTP
// (nodemailer) — SMTP_HOST is always required now that Resend has been
// dropped entirely (was a fallback for while a sending domain awaited DNS
// verification; no longer used). Originally lived only in
// send-vehicle-request.mts; extracted here once create-user.mts also needed
// to send mail, so both share one transport implementation instead of
// duplicating it.
//
// On staging (since 2026-12-22) every mail first passes routeStagingMail: it
// goes out only if every recipient is on STAGING_MAIL_ALLOWLIST; otherwise it
// is redirected to STAGING_MAIL_CATCHALL, or dropped if that isn't set.
// Staging will hold a copy of production, with real people's addresses.
import nodemailer from "nodemailer";
import { reportError } from "./errorReport.js";
import { isStagingEnvironment } from "./environment.js";

/** Escapes the five HTML-significant characters so user-supplied values can't break out of a generated email's markup. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The fields of a nodemailer error worth reading: `code` (EAUTH, ECONNECTION, …), the SMTP reply code and the server's raw reply text. */
type SmtpError = { code?: string; responseCode?: number; response?: string; message?: string };

/**
 * Turns a nodemailer failure into a Danish message that says which setting to
 * check. A bare "Invalid login: 535 …" didn't make that clear (2026-11-12, when
 * production's SMTP password had stopped working). Admins see this text, so it
 * names the env vars and the SMTP login, but never the password.
 */
export function describeSmtpError(error: unknown, settings: { host: string; port: number; user: string }): string {
  const e = (error ?? {}) as SmtpError;
  const serverReply = e.response?.trim() || e.message?.trim() || "intet svar";
  const where = `${settings.host}:${settings.port}`;
  switch (e.code) {
    case "EAUTH":
      return `Mailserveren (${settings.host}) afviste login for ${settings.user}${e.responseCode ? ` (SMTP ${e.responseCode})` : ""}. Adgangskoden (SMTP_PASS) er sandsynligvis forkert eller udløbet, eller kontoen er spærret. Serverens svar: ${serverReply}`;
    case "ECONNECTION":
    case "ETIMEDOUT":
    case "ESOCKET":
    case "EDNS":
      return `Kunne ikke forbinde til mailserveren ${where} (${e.code}). Tjek SMTP_HOST/SMTP_PORT, eller om mailserveren er nede. Detaljer: ${serverReply}`;
    case "ETLS":
      return `Den krypterede forbindelse til mailserveren ${where} fejlede (ETLS). Tjek SMTP_PORT (587 = STARTTLS, 465 = TLS). Detaljer: ${serverReply}`;
    case "EENVELOPE":
      return `Mailserveren afviste afsender eller modtager${e.responseCode ? ` (SMTP ${e.responseCode})` : ""}. Tjek modtagerens emailadresse og SMTP_FROM. Serverens svar: ${serverReply}`;
    default:
      return `Mailfejl${e.code ? ` (${e.code})` : ""}${e.responseCode ? ` (SMTP ${e.responseCode})` : ""} via ${where}: ${serverReply}`;
  }
}

/** Where a mail goes on staging: unchanged, redirected to the catch-all (subject says who it was for), or nowhere (null). */
export type StagingMailRoute = { to: string; subject: string } | null;

/** Whether one address matches an allowlist entry: an exact address, or "@domain" for a whole domain. Case-insensitive. */
function isAllowlisted(address: string, allowlist: string[]): boolean {
  const lower = address.trim().toLowerCase();
  return allowlist.some((entry) => (entry.startsWith("@") ? lower.endsWith(entry) : lower === entry));
}

/**
 * Decides where a mail may go. Off staging: unchanged. On staging: unchanged
 * only if EVERY recipient (comma-separated) is allowlisted; otherwise the
 * whole mail goes to the catch-all instead, with the original recipients in
 * the subject, or nowhere when no catch-all is set. With no allowlist at all
 * nothing reaches a real recipient (fails closed). Pure: the environment and
 * settings are passed in, so it can be tested.
 */
export function routeStagingMail(
  mail: { to: string; subject: string },
  settings: { staging: boolean; allowlist: string | undefined; catchall: string | undefined },
): StagingMailRoute {
  if (!settings.staging) return mail;
  const allowlist = (settings.allowlist ?? "")
    .split(/[,\s]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  const recipients = mail.to.split(",").map((address) => address.trim()).filter(Boolean);
  if (recipients.length > 0 && recipients.every((address) => isAllowlisted(address, allowlist))) return mail;
  const catchall = settings.catchall?.trim();
  if (!catchall) return null;
  return { to: catchall, subject: `[STAGING til ${recipients.join(", ")}] ${mail.subject}` };
}

/** What sendMail/sendMailUnreported resolve to: success, or a Danish error text from describeSmtpError. */
export type SendMailResult = { ok: true } | { ok: false; error: string };

/**
 * Sends one HTML email via plain SMTP (nodemailer). Returns a plain
 * ok/error result rather than throwing, so the caller can turn a failure
 * into a friendly Danish error response without a try/catch at the call
 * site. The error text comes from describeSmtpError.
 *
 * A failure is also reported to support (errorReport.ts, since 2026-12-05).
 * Only the recipient's domain goes into that report, not the full address.
 */
export async function sendMail(args: { to: string; subject: string; html: string }): Promise<SendMailResult> {
  const result = await sendMailUnreported(args);
  if (!result.ok) {
    await reportError({
      source: "mail",
      message: result.error,
      context: { modtagerdomæne: args.to.split("@")[1] ?? "(ukendt)", emne: args.subject },
    });
  }
  return result;
}

/**
 * sendMail without the error report. Used by errorReport.ts itself to send
 * the alert email (a failure there must not report itself again); everything
 * else should call sendMail.
 */
export async function sendMailUnreported(mail: { to: string; subject: string; html: string }): Promise<SendMailResult> {
  const route = routeStagingMail(mail, {
    staging: isStagingEnvironment(),
    allowlist: process.env.STAGING_MAIL_ALLOWLIST,
    catchall: process.env.STAGING_MAIL_CATCHALL,
  });
  if (route === null) {
    // Dropped on staging: counts as sent, so the flow that sent it carries on as it would in production.
    console.log(`[mailer] staging: mail til ${mail.to.split("@")[1] ?? "(ukendt)"}-adresse ikke sendt (ikke på STAGING_MAIL_ALLOWLIST, ingen STAGING_MAIL_CATCHALL).`);
    return { ok: true };
  }
  const args = { ...mail, ...route };

  const smtpHost = process.env.SMTP_HOST;
  if (!smtpHost) {
    return { ok: false, error: "Serveren mangler SMTP_HOST." };
  }

  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  if (!smtpUser || !smtpPass) {
    return { ok: false, error: "Serveren mangler SMTP_USER/SMTP_PASS." };
  }

  const smtpPort = Number(process.env.SMTP_PORT ?? 587);
  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    // Port 465 is implicit TLS from the first byte; 587 (and everything
    // else) starts in plaintext and upgrades via STARTTLS instead —
    // nodemailer needs to be told which one applies for the given port.
    secure: smtpPort === 465,
    auth: { user: smtpUser, pass: smtpPass },
    // nodemailer's own defaults wait up to 2 min to connect and 10 min on an
    // idle socket — far past Netlify's Function limit, so a stuck mail
    // server used to kill the whole request. Fail fast with a real error
    // instead (code review 2026-09-26).
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });

  try {
    await transporter.sendMail({
      from: process.env.SMTP_FROM ?? smtpUser,
      to: args.to,
      subject: args.subject,
      html: args.html,
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: describeSmtpError(error, { host: smtpHost, port: smtpPort, user: smtpUser }) };
  }
}
