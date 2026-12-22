// Which environment a Netlify Function is running against, for the staging
// safety switches (staging rework, 2026-12-22). Staging is recognised by its
// DATABASE, not by the Netlify site: the service-role client's Supabase URL
// is the staging project's. That covers dev.fleetii.dk, its deploy previews
// and localhost (which all use the staging database), and never production.
//
// What depends on it:
// - mailer.ts: on staging, mail goes only to allowlisted addresses
//   (STAGING_MAIL_ALLOWLIST); anything else goes to STAGING_MAIL_CATCHALL or
//   is dropped — staging will hold a copy of production with real people's
//   addresses.
// - twoHireCredentials.ts: on staging, 2hire is used only for demo customers
//   (costumers.demo), so a copy of production can't command a real car.
// - testDataGuard.ts: the seed Functions' "staging database only" check.

/** The staging Supabase project's host. Hardcoded on purpose: changing it must be an explicit, reviewed code change. */
export const STAGING_SUPABASE_HOST = "owbbihnbocuczbdogzxv.supabase.co";

/** The Supabase host the service-role client connects to — same env var resolution as adminClient.ts's getAdminClient, or null if unset/unparsable. */
export function supabaseHost(): string | null {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** True when this Function talks to the staging database (see the top of this file). */
export function isStagingEnvironment(): boolean {
  return supabaseHost() === STAGING_SUPABASE_HOST;
}
