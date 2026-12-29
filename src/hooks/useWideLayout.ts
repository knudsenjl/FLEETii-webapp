// The "wide format" choice for mobile-first pages (2026-12-21).
//
// Every page (PageShell) is shown as on an iPhone: a phone-width column on
// every screen. In a window of 480 px or wider (iPad, PC) the
// header's top icon row offers a button that switches them back to the wide
// layout they had before. The choice is one setting for all those pages,
// remembered on this device (localStorage), and shared live between every
// component that reads it: the header button and the page frame update
// together, and other open tabs follow via the "storage" event.
import { useCallback, useSyncExternalStore } from "react";
import { useFitsPhoneFrame } from "./useMediaQuery";

const STORAGE_KEY = "fleetii-wide-layout";
/** Components currently subscribed in this tab, told when the choice changes. */
const listeners = new Set<() => void>();

/** The stored choice; false (phone layout) when nothing is stored or storage is blocked. */
function readWidePreference(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** useSyncExternalStore subscription: this tab's changes plus other tabs' (storage event). */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The stored wide-format choice and a setter. Remembered on this device; every reader updates at once. */
export function useWidePreference(): [boolean, (wide: boolean) => void] {
  const wide = useSyncExternalStore(subscribe, readWidePreference, () => false);
  const setWide = useCallback((next: boolean) => {
    try {
      if (next) localStorage.setItem(STORAGE_KEY, "1");
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Storage blocked (private mode etc.): the choice can't be kept, so nothing changes.
    }
    listeners.forEach((listener) => listener());
  }, []);
  return [wide, setWide];
}

/** True when a mobile-first page should be shown wide right now: the user chose wide format AND the window is 480 px or wider (a phone held upright always keeps the phone layout). */
export function useWideLayoutActive(): boolean {
  const [wide] = useWidePreference();
  const fitsPhoneFrame = useFitsPhoneFrame();
  return wide && fitsPhoneFrame;
}
