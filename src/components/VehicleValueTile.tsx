// One value tile on BookingDetailsPage (doc/reservationsdetaljer.md §1.3):
// a bordered box with a small label, a large value and an icon on the
// right — e.g. "Drivmiddel" / "El · 82 %". Two sit side by side.
import type { ReactNode } from "react";

interface VehicleValueTileProps {
  /** Small label on top, e.g. "Drivmiddel" or "Drivmiddel · 14:05" when data ages are shown. */
  label: string;
  /** The value, e.g. "El · 82 %" ("—" when unknown). */
  value: string;
  /** A 22 px line icon, e.g. <FuelIcon />. */
  icon: ReactNode;
}

/** The bordered tile. */
export function VehicleValueTile({ label, value, icon }: VehicleValueTileProps) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-brand-100 px-[14px] py-3">
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-xs text-brand-500">{label}</span>
        <span className="truncate text-base font-semibold text-brand-900">{value}</span>
      </div>
      <span className="shrink-0 text-brand-500">{icon}</span>
    </div>
  );
}
