// The white panel of the Reservationsdetaljer look (doc/reservationsdetaljer.md
// §1), for screens without a map: rounded 24 px corners (all four since
// 2026-12-23, user request; were top only) and a soft upward
// shadow, filling the rest of the screen under the PageHeader, with a
// scrolling content area (16 px top / 20 px sides, 10 px between blocks) and
// an optional footer pinned to the bottom (1 px top line, the screen's main
// buttons within thumb reach). Used by DropInGuestPage.tsx and
// ReservationPage.tsx (2026-12-23).
import type { ReactNode } from "react";
import { ScrollArea } from "./ScrollArea";

interface SheetPanelProps {
  /** The scrolling content: usually TileCards. */
  children: ReactNode;
  /** The pinned footer's content (e.g. a 2-column button grid); omitted = no footer. */
  footer?: ReactNode;
}

/** The panel: content that scrolls when too tall (with the floating "Rul ned" button while there is more below, see ScrollArea), footer always visible. */
export function SheetPanel({ children, footer }: SheetPanelProps) {
  return (
    <div className="mt-3 flex min-h-0 flex-1 flex-col rounded-[24px] bg-white shadow-[0_-6px_16px_rgba(12,29,47,0.08)]">
      <ScrollArea className="flex flex-col gap-[10px] px-5 pt-4 pb-4">{children}</ScrollArea>
      {footer && <div className="shrink-0 border-t border-[#eef1f4] px-5 pt-2 pb-4">{footer}</div>}
    </div>
  );
}
