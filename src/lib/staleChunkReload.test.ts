// Tests for staleChunkReload.ts: which errors count as stale chunks, the
// 30-second loop guard, and that a second failure in the same page load
// (preloadError + the import's own rejection) is swallowed, not reported.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Minimal in-memory sessionStorage stand-in for the node test environment. */
function fakeSessionStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
}

/** Loads a fresh copy of the module, so its per-page-load flag starts false. */
async function loadModule() {
  vi.resetModules();
  return import("./staleChunkReload");
}

describe("isStaleChunkError", () => {
  it("recognises the browsers' wording and ignores other errors", async () => {
    const { isStaleChunkError } = await loadModule();
    expect(isStaleChunkError(new TypeError("Failed to fetch dynamically imported module: x.js"))).toBe(true);
    expect(isStaleChunkError(new TypeError("error loading dynamically imported module"))).toBe(true);
    expect(isStaleChunkError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isStaleChunkError(new Error("Cannot read properties of undefined"))).toBe(false);
  });
});

describe("reloadOnceForNewBuild", () => {
  let reload: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    reload = vi.fn();
    vi.stubGlobal("window", { location: { reload } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reloads once and swallows a second failure in the same page load", async () => {
    vi.stubGlobal("sessionStorage", fakeSessionStorage());
    const { isReloadUnderWay, reloadOnceForNewBuild } = await loadModule();
    expect(isReloadUnderWay()).toBe(false);
    expect(reloadOnceForNewBuild()).toBe(true); // vite:preloadError
    expect(isReloadUnderWay()).toBe(true);
    expect(reloadOnceForNewBuild()).toBe(true); // ErrorBoundary, before the page unloads
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload again right after our own reload (real error, report it)", async () => {
    vi.stubGlobal("sessionStorage", fakeSessionStorage({ "fleetii-stale-chunk-reload-at": String(Date.now()) }));
    const { reloadOnceForNewBuild } = await loadModule();
    expect(reloadOnceForNewBuild()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads again once the 30-second guard has passed", async () => {
    vi.stubGlobal("sessionStorage", fakeSessionStorage({ "fleetii-stale-chunk-reload-at": String(Date.now() - 31_000) }));
    const { reloadOnceForNewBuild } = await loadModule();
    expect(reloadOnceForNewBuild()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
