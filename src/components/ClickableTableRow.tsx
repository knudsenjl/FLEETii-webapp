// One clickable row of an admin list table (wide format): the whole <tr> is
// a button (Enter/Space too), striped by its index, with an optional
// "selected" look. It was hand-copied in AllBookingsPage, ReceptionPage,
// AvailablePage, VehiclesPage and InstallationAdministrationPage (code
// review 2026-12-27, L23).
import type { ReactNode } from "react";

interface ClickableTableRowProps {
  /** The row's position in the list: odd rows get the light stripe. */
  index: number;
  /** Runs on a tap/click, and on Enter or Space while the row has focus. */
  onActivate: () => void;
  /** Set for a pick-one list (AvailablePage): the row then shows as chosen and reports aria-pressed. */
  selected?: boolean;
  /** Extra classes, e.g. a dimmed text color for an ended booking. */
  className?: string;
  children: ReactNode;
}

/** A table row that acts as one button (see the file comment). */
export function ClickableTableRow({ index, onActivate, selected, className = "", children }: ClickableTableRowProps) {
  const look = selected
    ? "bg-brand-100 text-brand-800"
    : index % 2 === 1
      ? "bg-brand-50/70 text-brand-700 hover:bg-brand-100"
      : "bg-white text-brand-700 hover:bg-brand-50";
  return (
    <tr
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onActivate}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onActivate();
        }
      }}
      className={`cursor-pointer transition ${look} ${className}`}
    >
      {children}
    </tr>
  );
}
