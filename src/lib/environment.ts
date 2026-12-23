// Whether the browser app is connected to the staging database — the client
// twin of netlify/functions/_shared/environment.ts (staging rework,
// 2026-12-22). Staging is recognised by its database (VITE_SUPABASE_URL is
// the staging Supabase project), so dev.fleetii.dk, its deploy previews and
// localhost all count, and production never does. Drives StagingBand and
// which customers get the "Mangler 2hire registrering" badge: visible
// reminders, not a safety boundary (those live server-side).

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

/**
 * Whether a customer gets the "Mangler 2hire registrering" badge
 * (AdminFrontpage.tsx, CostumerAdministrationPage.tsx): its 2hire
 * credentials are missing, and, on staging, it is a demo customer (user
 * request 2026-12-23). On staging only demo customers use 2hire at all; the
 * customers copied from production have their credentials removed on
 * purpose (scripts/refresh-staging), so the badge would only be noise there.
 */
export function showsMissingTwoHireBadge(
  costumer: { has_twohire_credentials: boolean | null; demo?: boolean | null },
  staging: boolean = isStagingSite(),
): boolean {
  if (costumer.has_twohire_credentials) return false;
  return !staging || costumer.demo === true;
}
