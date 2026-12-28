// "Is this mount the page the browser just reloaded?" — shared by the
// reload-only sessionStorage snapshots (useMapViewSnapshot.ts,
// useReloadPersistedBoolean.ts, FleetManagementPage.tsx), which each had
// their own copy (code review 2026-12-27, L22).
//
// The Navigation Timing entry says "reload" for the WHOLE life of the
// document, so the old check also treated every later in-app visit after
// an F5 as a reload and restored a stale snapshot. This one only answers
// true while the history entry is still the one the browser reloaded:
// React Router keeps a per-entry key in history.state, and the browser
// restores that state on reload. main.tsx imports this module first thing,
// so the initial key is read before the router pushes any new entry.

/** The key of the history entry this document was loaded on (null on a brand-new tab). */
function currentEntryKey(): string | null {
  try {
    const state = window.history.state as { key?: unknown } | null;
    return typeof state?.key === "string" ? state.key : null;
  } catch {
    return null;
  }
}

const loadedByReload = (() => {
  try {
    const [entry] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    return entry?.type === "reload";
  } catch {
    return false;
  }
})();

const reloadedEntryKey = currentEntryKey();

/** True when the document was loaded by a browser refresh (F5/reload button) AND the current history entry is the one that was refreshed — a later in-app navigation answers false. */
export function isPageReload(): boolean {
  return loadedByReload && currentEntryKey() === reloadedEntryKey;
}
