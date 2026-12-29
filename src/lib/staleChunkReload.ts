// Recovery from "stale chunk" errors after a deploy (2026-12-14).
//
// Every lazy-loaded page is its own JS file whose name carries a content hash
// (e.g. VehicleDetailsPage-B4mnFRUE.js). A tab that was opened before a new
// deploy still runs the old index.js, which asks for the old file names; the
// deploy has replaced those, so the dynamic import fails ("Failed to fetch
// dynamically imported module"). That is not a bug in the page: one reload
// fetches the new index.js and everything works. So instead of showing the
// error screen and emailing support, we reload once automatically.
//
// A sessionStorage timestamp guards against a reload loop: if the import
// still fails right after our own reload, the error is real (e.g. offline or
// a broken deploy) and goes the normal way (error screen + support alert).
//
// One missing chunk often fails twice in the same page: Vite's
// vite:preloadError fires first (and starts the reload), then the import
// itself rejects and reaches the ErrorBoundary before the browser has left
// the page. A module-level flag remembers that this page load already
// started a reload, so that second failure is swallowed too instead of
// tripping the loop guard and alerting support (fixed 2026-12-21).

const RELOAD_KEY = "fleetii-stale-chunk-reload-at";
const RELOAD_GUARD_MS = 30_000;

/** True once this page load has called window.location.reload(); reset only by the reload itself. */
let reloadStarted = false;

/** True while this page is about to be replaced by our own reload (ErrorBoundary then shows a blank page, not the error screen). */
export function isReloadUnderWay(): boolean {
  return reloadStarted;
}

/** True when the error is a failed load of a JS/CSS chunk (wording differs per browser). */
export function isStaleChunkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return (
    message.includes("Failed to fetch dynamically imported module") || // Chrome/Edge
    message.includes("error loading dynamically imported module") || // Firefox
    message.includes("Importing a module script failed") || // Safari
    message.includes("Unable to preload CSS") // Vite's CSS preload
  );
}

/**
 * Reloads the page to pick up the new build, unless we already did so within
 * the last 30 seconds. Returns true if a reload was started, or is already
 * under way in this page (the caller should then not report the error), and
 * false if the guard stopped it.
 */
export function reloadOnceForNewBuild(): boolean {
  if (reloadStarted) return true;
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // sessionStorage blocked (private mode etc.): no loop guard, so don't auto-reload.
    return false;
  }
  reloadStarted = true;
  window.location.reload();
  return true;
}
