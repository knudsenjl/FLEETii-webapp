// The Startspærre (immobiliser) status text and icon rule, shared by
// BookingDetailsPage.tsx's Startspærre pop-up and VehiclesPage.tsx's
// fleet-table pop-up, so both say and show the same thing. Startspærre is the effect of Lås: on after FLEETii's last
// confirmed "stop" command, off after "start" (see vehicleDataSource/types.ts).
import { formatDanishClock } from "./time";

/**
 * "Startspærre aktiv · kl. 14:05" / "Startspærre inaktiv · …", or
 * "Startspærre: ingen data endnu" when no lock/unlock is on record (active
 * null/undefined). The time (Danish, via formatDanishClock) is left out when
 * unknown.
 */
export function immobilizerStatusText(active: boolean | null | undefined, updatedAtIso: string | null | undefined, nowIso: string): string {
  if (active == null) return "Startspærre: ingen data endnu";
  const time = updatedAtIso ? ` · ${formatDanishClock(updatedAtIso, nowIso)}` : "";
  return `Startspærre ${active ? "aktiv" : "inaktiv"}${time}`;
}

/**
 * How the Startspærre icon is drawn (user decision 2026-12-23), on
 * Reservationsdetaljer and in the fleet table:
 * - on (active): no icon at all ("hidden"): that is the normal, safe state.
 * - off (inactive): grey-filled shield with a white check ("grey").
 * - no data (no Lås/Lås op on record): red-filled shield ("red"), since then
 *   nobody knows whether the car can be started.
 */
export function immobilizerIcon(active: boolean | null | undefined): "hidden" | "grey" | "red" {
  if (active == null) return "red";
  return active ? "hidden" : "grey";
}
