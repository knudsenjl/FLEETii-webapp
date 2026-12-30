// Turns one Supabase Auth "Send Email" hook payload into the Danish mails to
// send — used by supabase-auth-send-email.mts (2026-12-22), which then sends
// them through mailer.ts, so the staging allow list applies to Supabase's
// own auth mails too. Format per supabase.com/docs/guides/auth/auth-hooks/
// send-email-hook (read 2026-12-22).
//
// The app itself only triggers "recovery" (LoginPage's "Skift adgangskode");
// the other types are covered so nothing Supabase may send is silently lost.
// A link points at Supabase's own /auth/v1/verify with the token HASH in the
// "token" parameter, exactly as Supabase's examples build it; Supabase then
// redirects to redirect_to.
import { escapeHtml } from "./mailer.js";

/** The parts of the hook payload this module reads. */
export type SendEmailHookPayload = {
  user: { email: string; new_email?: string | null };
  email_data: {
    token?: string;
    token_hash?: string;
    token_new?: string;
    token_hash_new?: string;
    redirect_to?: string;
    email_action_type: string;
  };
};

/** One mail to send. */
export type AuthEmail = { to: string; subject: string; html: string };

/** Subject, lead text and button label for each type that carries a link. */
const LINK_MAILS: Record<string, { subject: string; lead: string; button: string }> = {
  recovery: {
    subject: "Skift adgangskode til FLEETii",
    lead: "Der er bedt om at skifte adgangskoden til din FLEETii-konto. Tryk på knappen for at vælge en ny adgangskode.",
    button: "Vælg ny adgangskode",
  },
  magiclink: { subject: "Log ind på FLEETii", lead: "Tryk på knappen for at logge ind på FLEETii.", button: "Log ind" },
  signup: { subject: "Bekræft din e-mail til FLEETii", lead: "Tryk på knappen for at bekræfte din e-mailadresse.", button: "Bekræft e-mail" },
  invite: { subject: "Du er inviteret til FLEETii", lead: "Du er inviteret til FLEETii. Tryk på knappen for at tage imod invitationen.", button: "Tag imod invitation" },
  email_change: { subject: "Bekræft skift af e-mail i FLEETii", lead: "Tryk på knappen for at bekræfte skiftet af e-mailadresse på din FLEETii-konto.", button: "Bekræft skift" },
};

/** Notices without a link (only sent if switched on in the Supabase project). */
const NOTICES: Record<string, string> = {
  password_changed_notification: "Adgangskoden til din FLEETii-konto er blevet ændret.",
  email_changed_notification: "E-mailadressen på din FLEETii-konto er blevet ændret.",
  phone_changed_notification: "Telefonnummeret på din FLEETii-konto er blevet ændret.",
  identity_linked_notification: "En ny login-metode er blevet knyttet til din FLEETii-konto.",
  identity_unlinked_notification: "En login-metode er blevet fjernet fra din FLEETii-konto.",
  mfa_factor_enrolled_notification: "En ny totrinsbekræftelse er blevet tilføjet til din FLEETii-konto.",
  mfa_factor_unenrolled_notification: "En totrinsbekræftelse er blevet fjernet fra din FLEETii-konto.",
};

const FOOTER = "Hvis det ikke var dig, kan du se bort fra denne mail eller kontakte din administrator.";

/** Supabase's verify link for one token hash. */
export function verifyLink(supabaseUrl: string, tokenHash: string, type: string, redirectTo: string | undefined): string {
  const url = new URL(`${supabaseUrl.replace(/\/+$/, "")}/auth/v1/verify`);
  url.searchParams.set("token", tokenHash);
  url.searchParams.set("type", type);
  if (redirectTo) url.searchParams.set("redirect_to", redirectTo);
  return url.toString();
}

/** A plain mail body: lead text, then a button (link mails) or a code (code mails), then the footer. */
function body(lead: string, extra: string): string {
  return `<div style="font-family:sans-serif;font-size:15px;color:#0f2740;line-height:1.5;">
    <p>${escapeHtml(lead)}</p>
    ${extra}
    <p style="color:#425c79;font-size:13px;">${escapeHtml(FOOTER)}</p>
  </div>`;
}

/** A link mail. The password-reset mail also names the account it is for (user request 2026-12-30), labelled as on the login page and in the welcome mail. */
function linkMail(to: string, type: string, link: string): AuthEmail {
  const texts = LINK_MAILS[type];
  const username = type === "recovery" ? `<p><strong>Brugernavn / e-mail:</strong> ${escapeHtml(to)}</p>` : "";
  return {
    to,
    subject: texts.subject,
    html: body(
      texts.lead,
      `${username}<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#1e847a;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">${escapeHtml(texts.button)}</a></p>`,
    ),
  };
}

/**
 * The mails for one hook call. Email change (Supabase's warning: the hash
 * field names are reversed for backward compatibility): the NEW address gets
 * token_hash; with Secure Email Change on, the CURRENT address also gets one,
 * with token_hash_new.
 */
export function buildAuthEmails(payload: SendEmailHookPayload, supabaseUrl: string): AuthEmail[] {
  const { user, email_data: data } = payload;
  const type = data.email_action_type;

  if (type === "email_change") {
    const mails: AuthEmail[] = [];
    if (user.new_email && data.token_hash) mails.push(linkMail(user.new_email, type, verifyLink(supabaseUrl, data.token_hash, type, data.redirect_to)));
    if (data.token_hash_new) mails.push(linkMail(user.email, type, verifyLink(supabaseUrl, data.token_hash_new, type, data.redirect_to)));
    return mails;
  }
  if (LINK_MAILS[type] && data.token_hash) {
    return [linkMail(user.email, type, verifyLink(supabaseUrl, data.token_hash, type, data.redirect_to))];
  }
  if (NOTICES[type]) {
    return [{ to: user.email, subject: "Besked fra FLEETii", html: body(NOTICES[type], "") }];
  }
  // Codes (reauthentication, "email" OTP) and anything unknown: the code, if there is one.
  const code = data.token ? `<p style="font-size:22px;font-weight:700;letter-spacing:0.1em;">${escapeHtml(data.token)}</p>` : "";
  return [{ to: user.email, subject: "Din bekræftelseskode til FLEETii", html: body("Brug denne kode til at bekræfte handlingen i FLEETii:", code) }];
}
