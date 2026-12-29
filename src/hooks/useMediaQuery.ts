// Tracks a CSS media query from JavaScript, for layouts that change their
// structure (not just their styling) at a breakpoint — e.g.
// BookingDetailsPage's admin desktop layout in wide format, and the wide-format
// choice for mobile-first pages (useWideLayout.ts).
import { useEffect, useState } from "react";

/** Whether the media query currently matches; updates when it starts or stops matching. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/**
 * Whether the window is wide enough to draw the phone layout in the reference
 * phone's frame (PageShell.tsx): 480 px, above every iPhone held upright
 * (about 440 px at most), which therefore always fills its screen. Lower than
 * useIsDesktop on purpose (user request 2026-12-29): at 768 px a PC window
 * lost the frame while there was still plenty of room for it.
 */
export function useFitsPhoneFrame(): boolean {
  return useMediaQuery("(min-width: 480px)");
}

/** Tailwind's md breakpoint (768 px and wider). */
export function useIsDesktop(): boolean {
  return useMediaQuery("(min-width: 768px)");
}
