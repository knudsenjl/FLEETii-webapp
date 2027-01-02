// The page address that goes into an error report to support — shared by
// the browser (reportClientError.ts) and the server (report-client-error.mts),
// so it stays runtime-neutral (no browser or Supabase imports).

/**
 * Drops the query string and the #fragment from a page URL. The fragment can
 * hold secrets: a drop-in guest's link token (/gaest#<token>, which can lock
 * and unlock a real car) and Supabase's recovery link (#access_token=…). The
 * query string is dropped for the same reason. Code review 2026-12-27, M3.
 */
export function reportablePageUrl(url: string): string {
  return url.split(/[?#]/, 1)[0];
}
