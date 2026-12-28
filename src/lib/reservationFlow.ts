// One id per pass through the reservation flow (ReservationPage → Ledige
// køretøjer → Bekræft), so a finished flow can't be confirmed a second time
// (code review 2026-12-27, L8). Before, after Bekræft the browser's Back led
// to Ledige køretøjer with the same history state, and "Reserver" + Bekræft
// made a second, identical booking (on another vehicle, since the overlap
// constraint only stops the same one).
//
// ReservationPage gives each "Find ledigt køretøj" a new id (newReservationFlowId),
// carried in router state as `reservationFlowId`. ConfirmPage marks it done
// after a successful insert/update (markReservationFlowDone); AvailablePage
// and ConfirmPage then treat a done flow as over (isReservationFlowDone).
// Kept in sessionStorage, so it survives a reload of the tab but not a new tab.

const STORAGE_KEY = "fleetii.doneReservationFlows";
/** Only the newest ids are kept; a flow older than this many bookings ago is long out of reach of Back. */
const MAX_REMEMBERED = 50;

/** The remembered done ids (empty if sessionStorage is unavailable or holds garbage). */
function readDone(): string[] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** A fresh id for a new pass through the flow. */
export function newReservationFlowId(): string {
  return crypto.randomUUID();
}

/** The `reservationFlowId` carried in a router state, if any. */
export function reservationFlowIdOf(state: unknown): string | null {
  if (!state || typeof state !== "object") return null;
  const id = (state as { reservationFlowId?: unknown }).reservationFlowId;
  return typeof id === "string" && id ? id : null;
}

/** Records that the flow `id` ended in a saved booking. No-op for null. */
export function markReservationFlowDone(id: string | null): void {
  if (!id) return;
  try {
    const done = readDone().filter((v) => v !== id);
    done.push(id);
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(done.slice(-MAX_REMEMBERED)));
  } catch {
    // sessionStorage unavailable (private mode quota …): nothing to remember with.
  }
}

/** Whether the flow `id` already ended in a saved booking. False for null. */
export function isReservationFlowDone(id: string | null): boolean {
  return id !== null && readDone().includes(id);
}
