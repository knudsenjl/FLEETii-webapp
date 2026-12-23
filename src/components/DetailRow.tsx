// One read-only label/value line inside a TileCard (Reservationsdetaljer
// look): grey label on the left, the value right-aligned in brand-900.
// Used by VehicleDetailsPage.tsx's "Detaljer" card and ConfirmPage.tsx's
// summary cards (2026-12-23).
import type { ReactNode } from "react";

/** The line: label left, value right (a long value wraps under itself, right-aligned). */
export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 text-sm">
      <span className="shrink-0 text-brand-500">{label}</span>
      <span className="min-w-0 text-right break-words text-brand-900">{children}</span>
    </div>
  );
}
