// A titled card with a row of equal-width action buttons, in the
// Reservationsdetaljer look (doc/reservationsdetaljer.md §1.3 tiles): white,
// 1 px brand-100 border, 12 px radius, 12×14 px padding, a 16 px semibold
// title with a 22 px line icon on the right. First used for /admin's
// "Reservationer" card (user request 2026-12-23: Drop-in · Normal · Liste).
// The buttons are passed
// as children; ActionCard lays them out in one row and makes them equal.
import type { ReactNode } from "react";

interface ActionCardProps {
  /** The card's title, e.g. "Reservationer". */
  title: string;
  /** Optional 22 px line icon shown right of the title (e.g. <CalendarIcon />). */
  icon?: ReactNode;
  /** The action buttons, usually <Button pill>; they share the row equally (see fitLabels). */
  children: ReactNode;
  /** Sizes each button after its label instead of making them equal, with the spare width shared out: for a row whose longest label doesn't fit an equal share (e.g. /admin's Køretøjer card). */
  fitLabels?: boolean;
}

/** The card: title row, then the buttons side by side (10 px gap). */
export function ActionCard({ title, icon, children, fitLabels = false }: ActionCardProps) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-brand-100 bg-white px-[14px] py-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-brand-900">{title}</h2>
        {icon && <span className="shrink-0 text-brand-500">{icon}</span>}
      </div>
      <div className={`grid ${fitLabels ? "auto-cols-auto" : "auto-cols-fr"} grid-flow-col gap-[10px]`}>{children}</div>
    </section>
  );
}
