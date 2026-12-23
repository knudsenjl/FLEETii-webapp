// One value tile on BookingDetailsPage and VehicleDetailsPage
// (doc/reservationsdetaljer.md §1.3): a bordered box with a small label, a
// large value and an icon on the right — e.g. "Drivmiddel" / "El · 82 %".
// The pages lay four of them in a 2×2 grid: Kilometer · Rækkevidde, then
// Drivmiddel · Batteri (className can add grid classes such as "col-span-2").
//
// The data age is not written in the label (user request 2026-12-23): when
// `updated` is given, the icon becomes a tap button whose pop-up says
// "Sidst opdateret kl. HH:MM" (UI rules: tap pop-ups, no hover tooltips).
// Without a value ("—") the pop-up says "Ingen tilgængelig data endnu"
// instead, for every role (user request 2026-12-23).
import type { ReactNode } from "react";
import { TableIconPopupButton } from "./TableIconPopupButton";

interface VehicleValueTileProps {
  /** Small label on top, e.g. "Drivmiddel". */
  label: string;
  /** The value, e.g. "El · 82 %"; "—" when unknown (the icon's pop-up then says "Ingen tilgængelig data endnu"). */
  value: string;
  /** A 22 px line icon, e.g. <FuelIcon />. */
  icon: ReactNode;
  /** When the value was last updated, e.g. "kl. 14:05" (from formatDanishClock). Given: the icon opens a "Sidst opdateret …" pop-up. Null/omitted: a plain icon. */
  updated?: string | null;
  /** Extra grid classes, e.g. "col-span-2" for a full-width tile. */
  className?: string;
}

/** The bordered tile. */
export function VehicleValueTile({ label, value, icon, updated = null, className = "" }: VehicleValueTileProps) {
  /** The icon's pop-up text: the data age, or "no data yet" when there is no value; null = a plain icon. */
  const message = value === "—" ? "Ingen tilgængelig data endnu" : updated ? `Sidst opdateret ${updated}` : null;
  return (
    <div className={`${className} flex min-w-0 items-center justify-between gap-2 rounded-xl border border-brand-100 px-[14px] py-3`}>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-xs text-brand-500">{label}</span>
        <span className="truncate text-base font-semibold text-brand-900">{value}</span>
      </div>
      {message ? (
        <TableIconPopupButton label={`${label}: ${message}`} icon={icon} message={message} />
      ) : (
        <span className="shrink-0 text-brand-500">{icon}</span>
      )}
    </div>
  );
}
