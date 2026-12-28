// Client-side shape of a drop-in reservation's guest (a walk-in visitor with
// no FLEETii account — see the drop-in reservation plan). Collected on
// DropInGuestPage.tsx and used across ReservationPage → AvailablePage →
// ConfirmPage, which finally sends it to
// netlify/functions/create-drop-in-booking.mts. Never written by the client
// itself — booking_guests has no client-side write grants.
//
// The guest's details are kept IN MEMORY only (the store below), never in
// the browser's history state: on a shared reception PC the next person
// could otherwise press Back and read the previous guest's name, email,
// phone, address and driving-licence number (code review M22). History
// state carries only a random key (`dropInGuestKey`); the details are
// forgotten after Bekræft, on logout, and on any reload of the page.

export type DropInGuest = {
  name: string;
  email: string;
  phone: string;
  address: string;
  licenseNo: string;
  /** "Kørekort og legitimation kontrolleret" — the receptionist's own confirmation; FLEETii stores no ID data. */
  idChecked: boolean;
};

/** The Anvendelse a drop-in starts with (user decision 2026-09-26); still editable on ReservationPage. */
export const DROP_IN_DEFAULT_ANVENDELSE = "Prøvekørsel";

/** How a drop-in booking is labelled where a Bruger would be: "Drop-in: ‹navn›" for admins, just "Drop-in" when the name isn't known or mustn't be shown (regular users). */
export function dropInLabel(name?: string | null): string {
  return name ? `Drop-in: ${name}` : "Drop-in";
}

/** Whether every required guest field is filled in (all five are required), the email looks like one, and "Kørekort og legitimation kontrolleret" is ticked (user decisions 2026-09-26). Mirrors create-drop-in-booking.mts's own server-side check. */
export function isDropInGuestComplete(guest: DropInGuest): boolean {
  return (
    Boolean(guest.name.trim() && guest.phone.trim() && guest.address.trim() && guest.licenseNo.trim()) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guest.email.trim()) &&
    guest.idChecked
  );
}

/** The in-memory guest store (see the file comment), keyed by the random dropInGuestKey kept in history state. */
const guestStore = new Map<string, DropInGuest>();

/** The router-state field that names a drop-in flow's guest. */
export type DropInGuestState = { dropInGuestKey?: string };

/** The drop-in key in router state, or null when this isn't a drop-in flow. */
export function dropInGuestKeyOf(state: unknown): string | null {
  const key = (state as DropInGuestState | null)?.dropInGuestKey;
  return typeof key === "string" && key ? key : null;
}

/** Stores the guest under `key` (a fresh random one when omitted) and returns the key, to put in router state as `dropInGuestKey`. */
export function rememberDropInGuest(guest: DropInGuest, key: string | null = null): string {
  const storeKey = key ?? crypto.randomUUID();
  guestStore.set(storeKey, guest);
  return storeKey;
}

/** Reads the drop-in flow's guest for router state, or null when this isn't a drop-in flow — or when its details are gone (see isLostDropInFlow). */
export function readDropInGuest(state: unknown): DropInGuest | null {
  const key = dropInGuestKeyOf(state);
  return key ? (guestStore.get(key) ?? null) : null;
}

/** True when router state belongs to a drop-in flow whose guest details are no longer in memory (the page was reloaded, or the booking was already confirmed). Pages then send the receptionist back to the guest form rather than carry on as an ordinary booking. */
export function isLostDropInFlow(state: unknown): boolean {
  const key = dropInGuestKeyOf(state);
  return key !== null && !guestStore.has(key);
}

/** Forgets one guest (after Bekræft). */
export function forgetDropInGuest(key: string | null): void {
  if (key) guestStore.delete(key);
}

/** Forgets every guest (on logout). */
export function forgetAllDropInGuests(): void {
  guestStore.clear();
}
