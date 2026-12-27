// Tracks whether a scroll area has more content below what is visible, and
// scrolls it down one screenful (user request 2026-12-27: a floating "v"
// button, see ScrollMoreButton.tsx, like other apps show when there is more
// to see). Used through ScrollArea.tsx and ListCard.tsx.
import { useCallback, useEffect, useState, type RefObject } from "react";

/** How many px from the bottom still count as "at the bottom" (sub-pixel rounding, the last row's border). */
const BOTTOM_TOLERANCE_PX = 8;

/** Part of the visible height one tap scrolls: a little less than a full screenful, so the last lines stay in view as context. */
const PAGE_FRACTION = 0.85;

/** True when the element can scroll further down than it is now. Exported for tests. */
export function hasMoreBelow(scrollHeight: number, scrollTop: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight > BOTTOM_TOLERANCE_PX;
}

/** How far one tap scrolls for a scroll area this tall. Exported for tests. */
export function pageStep(clientHeight: number): number {
  return Math.max(1, Math.round(clientHeight * PAGE_FRACTION));
}

/**
 * Watches `ref`'s scroll position and size. Also reports the width of its
 * vertical scrollbar, if it takes up space. `canScrollDown` is true while
 * there is content below the visible part; it follows scrolling, the area's
 * own size, its children's sizes (e.g. a section unfolding) and children
 * being added or removed. `scrollDown` scrolls one screenful, smoothly; the
 * browser stops at the bottom by itself.
 */
export function useScrollMore(ref: RefObject<HTMLElement | null>): { canScrollDown: boolean; scrollDown: () => void; scrollbarWidth: number } {
  const [canScrollDown, setCanScrollDown] = useState(false);
  /** Width in px of the area's own vertical scrollbar (0 for the overlay scrollbars of phones and macOS), so the button can sit just clear of it (user request 2026-12-27). */
  const [scrollbarWidth, setScrollbarWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let frame = 0;
    // Batched into one check per animation frame, since scroll and size events can fire many times a frame.
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setCanScrollDown(hasMoreBelow(element.scrollHeight, element.scrollTop, element.clientHeight));
        setScrollbarWidth(Math.max(0, element.offsetWidth - element.clientWidth));
      });
    };
    update();
    element.addEventListener("scroll", update, { passive: true });

    // jsdom (tests) has neither observer; the scroll listener alone is enough there.
    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    const observeChildren = () => {
      if (!resizeObserver) return;
      resizeObserver.observe(element);
      for (const child of Array.from(element.children)) resizeObserver.observe(child);
    };
    observeChildren();
    const mutationObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            observeChildren();
            update();
          })
        : null;
    mutationObserver?.observe(element, { childList: true, subtree: true });

    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("scroll", update);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [ref]);

  const scrollDown = useCallback(() => {
    const element = ref.current;
    if (element) element.scrollBy({ top: pageStep(element.clientHeight), behavior: "smooth" });
  }, [ref]);

  return { canScrollDown, scrollDown, scrollbarWidth };
}
