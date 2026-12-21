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

/** Tailwind's md breakpoint (768 px and wider). */
export function useIsDesktop(): boolean {
  return useMediaQuery("(min-width: 768px)");
}
