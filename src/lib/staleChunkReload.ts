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

const RELOAD_KEY = "fleetii-stale-chunk-reload-at";
const RELOAD_GUARD_MS = 30_000;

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
 * the last 30 seconds. Returns true if a reload was started (the caller should
 * then not report the error), false if the guard stopped it.
 */
export function reloadOnceForNewBuild(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // sessionStorage blocked (private mode etc.): no loop guard, so don't auto-reload.
    return false;
  }
  window.location.reload();
  return true;
}
