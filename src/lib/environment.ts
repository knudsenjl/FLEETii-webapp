// Whether the browser app is connected to the staging database — the client
// twin of netlify/functions/_shared/environment.ts (staging rework,
// 2026-12-22). Staging is recognised by its database (VITE_SUPABASE_URL is
// the staging Supabase project), so dev.fleetii.dk, its deploy previews and
// localhost all count, and production never does. Drives StagingBand only:
// a visible reminder, not a safety boundary (those live server-side).

/** The staging Supabase project's host; keep in step with STAGING_SUPABASE_HOST in netlify/functions/_shared/environment.ts. */
const STAGING_SUPABASE_HOST = "owbbihnbocuczbdogzxv.supabase.co";

/** True when VITE_SUPABASE_URL points at the staging database. */
export function isStagingSite(url: string | undefined = import.meta.env.VITE_SUPABASE_URL): boolean {
  if (!url) return false;
  try {
    return new URL(url).host === STAGING_SUPABASE_HOST;
  } catch {
    return false;
  }
}
