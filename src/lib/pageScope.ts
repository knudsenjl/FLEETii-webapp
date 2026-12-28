// The department a page is showing, kept in that page's own browser-history
// entry (react-router's location.state) instead of in the database.
//
// Simple department selection (2026-12-27, replaces the persisted Data
// Filter): every page starts in the user's Hjemmeafdeling (a sysadm: "Alle").
// Picking another department in the page's title-row dropdown replaces the
// current history entry's state with the choice, so it survives a browser
// refresh and comes back with Tilbage, but a page opened fresh starts on the
// home department again. Nothing is saved server-side: RLS lets a user reach
// every department they may access (can_access_department, see
// supabase/department_access_simple.sql), and the page narrows to the chosen
// one itself.
//
// AuthContext.tsx reads this to derive afdelingId/costumerId/
// afdelingScopedToAllGrants; hooks/useOpenInScope.ts uses withPageScope to
// open another page already scoped (e.g. Kundedetaljer → Køretøjer).

/** Key under which the choice sits inside location.state. Namespaced so it can't collide with a page's own router-state fields (e.g. ReservationPage's formSnapshot). */
export const PAGE_SCOPE_KEY = "__fleetiiPageScope";

/** One page's department choice. All fields null/false = the default (home department; sysadm: Alle). */
export interface PageScope {
  /** The chosen department, or null for the default/"Alle". */
  departmentId: string | null;
  /** Sysadm only: the chosen Kunde (also set when departmentId is, to that department's own costumer). Ignored for every other role, whose Kunde is fixed. */
  costumerId: string | null;
  /** Non-sysadm only: "Alle mine afdelinger" (every department the user may access). */
  allGrants: boolean;
}

/** Reads the page scope out of a location.state value of any shape; null when none was stored (or it's malformed). */
export function readPageScope(state: unknown): PageScope | null {
  if (!state || typeof state !== "object") return null;
  const raw = (state as Record<string, unknown>)[PAGE_SCOPE_KEY];
  if (!raw || typeof raw !== "object") return null;
  const { departmentId, costumerId, allGrants } = raw as Record<string, unknown>;
  return {
    departmentId: typeof departmentId === "string" && departmentId ? departmentId : null,
    costumerId: typeof costumerId === "string" && costumerId ? costumerId : null,
    allGrants: allGrants === true,
  };
}

/**
 * Just the page scope stored in `state`, as a fresh state object (empty when
 * none was stored). Use it to keep a page's department choice — including
 * "Alle mine afdelinger" — when a page replaces its own history entry with
 * new state, or to hand a list page's exact choice to a detail page that
 * later navigates back to that list.
 */
export function copyPageScope(state: unknown): Record<string, unknown> {
  const scope = readPageScope(state);
  return scope ? { [PAGE_SCOPE_KEY]: scope } : {};
}

/** Returns a copy of `state` (any shape; non-objects are treated as empty) with `scope` stored in it, keeping every other field the page put there. */
export function withPageScope(state: unknown, scope: PageScope): Record<string, unknown> {
  const base = state && typeof state === "object" ? (state as Record<string, unknown>) : {};
  return { ...base, [PAGE_SCOPE_KEY]: scope };
}
