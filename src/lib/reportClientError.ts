// Sends an error seen in the browser to support, via the
// report-client-error Function (which emails SUPPORT_ALERT_EMAIL, throttled;
// see netlify/functions/_shared/errorReport.ts). Added 2026-12-05.
//
// Fire-and-forget: it returns immediately, never throws and never rejects,
// so a caller can drop it into any error path without changing that path's
// behaviour. Reporting is off in local dev (import.meta.env.DEV), where the
// developer sees errors in the console anyway.
import { callFunction } from "./callFunction";

/** Recently sent messages, so the same error repeating in a loop (e.g. a re-render) is only sent once per page load. */
const alreadySent = new Set<string>();

/**
 * Reports one browser error. `source` is a short tag for where it happened
 * (e.g. "password-reset", "render", "window"; the server prefixes "client:").
 * `context` holds extra detail. Never put passwords, tokens or full email
 * addresses in it.
 */
export function reportClientError(source: string, message: string, context?: Record<string, unknown>): void {
  if (import.meta.env.DEV) return;
  const key = `${source}|${message}`;
  if (alreadySent.has(key) || alreadySent.size > 50) return;
  alreadySent.add(key);

  void callFunction("report-client-error", {
    body: { source, message, context, url: window.location.href, userAgent: navigator.userAgent },
  }).catch(() => {
    /* offline or similar: nothing sensible to do */
  });
}
