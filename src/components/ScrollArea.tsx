// A vertical scroll area with the floating "Rul ned" button (ScrollMoreButton)
// in its bottom right corner while there is more content below (user request
// 2026-12-27). Use it in place of a hand-written `overflow-y-auto` div inside
// a flex column: SheetPanel, the map sheets on Reservationsdetaljer /
// Køretøjsdetaljer / the guest page, DepartmentDetailsPage's settings box.
import { useRef, type ReactNode } from "react";
import { useScrollMore } from "../hooks/useScrollMore";
import { ScrollMoreButton } from "./ScrollMoreButton";

interface ScrollAreaProps {
  /** The scrolling content. */
  children: ReactNode;
  /** Classes for the scrolling element itself (layout, gap, padding). overflow-y-auto, min-h-0 and flex-1 are added here. */
  className?: string;
  /** Sizing of the outer (non-scrolling) wrapper within its flex parent; default "min-h-0 flex-1" (fill the remaining height). */
  outerClassName?: string;
}

/** The wrapper (relative, holds the button) and the scrolling element inside it. */
export function ScrollArea({ children, className = "", outerClassName = "min-h-0 flex-1" }: ScrollAreaProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { canScrollDown, scrollDown, scrollbarWidth } = useScrollMore(scrollRef);
  return (
    <div className={`relative flex flex-col ${outerClassName}`}>
      <div ref={scrollRef} className={`min-h-0 flex-1 overflow-y-auto ${className}`}>
        {children}
      </div>
      <ScrollMoreButton visible={canScrollDown} onClick={scrollDown} scrollbarWidth={scrollbarWidth} />
    </div>
  );
}
