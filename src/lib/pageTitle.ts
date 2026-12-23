// Builds a page's top-bar title from its screen name plus the names it is
// about, e.g. "Kort over køretøjer - Alpha Group" or "Brugeradministration -
// Alpha Group - Region NORD" (user request 2026-12-23: the customer or
// department name moves from a second heading into the title). Missing,
// empty or "—" (the app's "unknown" placeholder) names are left out, so
// with none it is just the screen name.

/** "base - name1 - name2", skipping null/undefined/empty/"—" names. */
export function pageTitle(base: string, ...names: (string | null | undefined)[]): string {
  return [base, ...names.filter((name): name is string => Boolean(name && name.trim() && name.trim() !== "—"))].join(" - ");
}
