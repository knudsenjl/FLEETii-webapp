// Shared, framework-free helpers for working with bookings and 2hire
// vehicles: column-name constants for the Supabase "bookings" table, mapping
// raw DB rows to display shapes, availability/free-period computation, and
// Danish date/time formatting. Kept dependency-free (no React) so it's
// usable from both pages and (via the requestValidation-style .js extension
// import trick) Netlify Functions.
// Imported straight from vehicleDataSource/types.ts (not the ./vehicleDataSource
// barrel) with an explicit .js extension — bookings.ts is also pulled into
// the Netlify Functions build (see this file's own header comment), whose
// tsconfig.functions.json uses Node's stricter "nodenext" module
// resolution, which requires an explicit extension on every relative
// import; types.ts is a dependency-free leaf file, so importing it directly
// avoids that requirement cascading into vehicleDataSource/index.ts too.
import type { Vehicle2Hire } from "./vehicleDataSource/types.js";
import { danishDayKey, formatDanishDate, toUtcMs, utcToDanishParts } from "./time.js";
import { dropInLabel } from "./dropIn.js";

// The "bookings" table's columns are named differently from the local field
// names pages use (see MappedBooking) — these constants are the single
// source of truth for the actual DB column names so a rename only needs to
// happen in one place.
export const BOOKING_ID_COLUMN = "booking_id";
export const VEHICLE_ID_COLUMN = "vehicle_id";
/** References user_profiles.user_id (uuid) — NOT an email. See supabase/bookings_user_to_user_id.sql. */
export const USER_ID_COLUMN = "user_id";
/** References departments.department_id (uuid) — NOT a department name. See supabase/bookings_department_to_department_id.sql. */
export const DEPARTMENT_COLUMN = "department_id";

/** Column list for a `.select(...)` that needs every field mapBookingRow() consumes — embeds user_profiles(email, user_ident, full_name) via the user_id FK (PostgREST resolves it automatically) so callers get display-ready email/Bruger-ID alongside the raw id in one round-trip, same idea as departments(name) would for department_id. */
// is_guest + booking_guests(name): a drop-in booking (see
// supabase/applied/bookings_drop_in_guests.sql). booking_guests' RLS only
// returns the row to admins of the vehicle's costumer and sysadm, so the
// embedded name is simply null for a regular user — who then sees just
// "Drop-in" (bookingUserLabel), never the guest's name.
export const BOOKINGS_SELECT_COLUMNS = `${BOOKING_ID_COLUMN}, ${VEHICLE_ID_COLUMN}, start, end, usage, ${USER_ID_COLUMN}, user_profiles(email, user_ident, full_name), ${DEPARTMENT_COLUMN}, is_guest, booking_guests(name)`;

/** The propellant values vehicle_profiles.drivmiddel (and costumer_orders.drivmiddel) allow, per their shared CHECK constraint — see supabase/applied/vehicle_profiles_add_drivmiddel.sql / costumer_orders_add_drivmiddel.sql (plus vehicle_profiles_costumer_orders_drivmiddel_add_hybrid_variants.sql for the two Hybrid/* additions). Kept as a plain array (not an enum type) so every "Drivmiddel:" <select> (HandleVehiclePage.tsx, VehicleCreatePage.tsx) always matches the DB's own constraint from one shared source. */
export const DRIVMIDDEL_OPTIONS = ["Benzin", "Diesel", "El", "Hybrid", "Hybrid/Benzin", "Hybrid/Diesel", "Brint"] as const;

export type DisplayVehicle = Vehicle2Hire & {
  vehicle: string;
  department: string;
  status: string;
};

/** Maps a raw 2hire vehicle onto the display shape used by the fleet/vehicle-detail pages. */
export function toDisplayVehicle(v: Vehicle2Hire): DisplayVehicle {
  return {
    ...v,
    vehicle: `${v.brand} ${v.model}`,
    department: "—",
    status: v.online === "TRUE" ? "Online" : "Offline",
  };
}

/** Raw shape of a row selected with BOOKINGS_SELECT_COLUMNS, straight off the Supabase "bookings" table. A null "end" means the booking is open-ended — it occupies the vehicle indefinitely from "start" onward, with no known end. */
export type BookingRow = {
  booking_id: string;
  /** The vehicle's real 2hire UUID vehicleId (see supabase/rename_vehicle_id_to_uuid.sql) — NOT the license plate. */
  vehicle_id: string;
  start: string;
  end: string | null;
  usage: string;
  /** References user_profiles.user_id — NOT an email (see supabase/bookings_user_to_user_id.sql). */
  user_id: string | null;
  /** The user_id FK's embedded relation (see BOOKINGS_SELECT_COLUMNS) — a single object, not an array, since user_id -> user_profiles is many-to-one. Null if user_id itself is null. */
  user_profiles: { email: string; user_ident: string | null; full_name?: string | null } | null;
  /** References departments.department_id — NOT a department name (see supabase/bookings_department_to_department_id.sql). */
  department_id: string | null;
  /** A drop-in booking (user_id is then always null) — see BOOKINGS_SELECT_COLUMNS. Optional so callers selecting fewer columns still type-check. */
  is_guest?: boolean;
  /** The drop-in guest's name via the one-to-one embed; null when not a drop-in OR not visible to this viewer (RLS). PostgREST may return a one-element array for some embeds, so both shapes are accepted. */
  booking_guests?: { name: string | null } | { name: string | null }[] | null;
};

/** A BookingRow reshaped for display: DB column names replaced with the local field names pages use, and start/end pre-split into separate Danish date/time strings. startIso/endIso are the original, unsplit ISO values — kept alongside the display strings for callers that need real timestamp comparisons (e.g. computeLockButtonState) rather than reconstructing a timestamp from "dd.mm.yyyy"/"HH:mm". A null endDate/end/endIso means the booking is open-ended (see BookingRow). */
export type MappedBooking = {
  id: string;
  vehicle: string;
  startDate: string;
  start: string;
  endDate: string | null;
  end: string | null;
  startIso: string;
  endIso: string | null;
  use: string;
  /** References user_profiles.user_id — NOT an email. Use userEmail for display. */
  userId: string | null;
  /** The booking's user's email, resolved via user_id's embedded join — kept as a genuine email (e.g. for a real mailto use later), NOT the display value. For display (e.g. BookingDetailsPage's "Bruger-ID" row), use userIdent first, falling back to this. Null if userId itself is null, or that user has no email. */
  userEmail: string | null;
  /** The booking's user's "Bruger-ID" (user_profiles.user_ident), resolved via the same embedded join as userEmail — the DISPLAY value wherever the app shows who a booking is for. Null if userId is null or that user has no user_ident set (callers should fall back to userEmail in that case). */
  userIdent: string | null;
  /** The booking's user's full name (user_profiles.full_name), for the Bruger row on BookingDetailsPage; null when not set or no user. */
  userFullName: string | null;
  /** References departments.department_id — NOT a department name. */
  departmentId: string | null;
  /** A drop-in booking (no FLEETii user — see BookingRow.is_guest). */
  isGuest: boolean;
  /** The drop-in guest's name, only for viewers allowed to see it (admins); null otherwise. */
  guestName: string | null;
};

/**
 * The booking currently being edited, as passed in via router state from
 * BookingDetailsPage's "Rediger reservation" button — carried through
 * ReservationPage/AvailablePage/ConfirmPage so confirming updates this row
 * (by booking_id) instead of inserting a new one, and so AvailablePage lets
 * this booking's own current vehicle bypass the department filter (see
 * AvailablePage's availableVehicles) even if it isn't in the vehicle list
 * the editing admin would otherwise see. userLabel is display-only.
 * departmentId pre-fills ConfirmPage's sysadm-only "Kunde/afdeling"
 * picker with this booking's own current department, rather than forcing a
 * re-pick from the full platform-wide list on every edit.
 */
export type EditingBooking = {
  bookingId: string;
  userId: string | null;
  userLabel: string | null;
  anvendelse: string;
  startIso: string;
  endIso: string | null;
  vehicleId: string;
  departmentId: string | null;
  /** Editing a drop-in booking: there's no user to (re)pick, and ConfirmPage must leave user_id NULL (bookings_guest_has_no_user). userLabel then carries its "Drop-in: ‹navn›" label. */
  isGuest?: boolean;
};

/**
 * Splits a UTC ISO timestamp into the DANISH "dd.mm.yyyy" date and "HH:mm"
 * time it corresponds to — the display edge of the "all times are UTC" rule
 * (see time.ts). Tolerates a bare date (no "T") or an empty string by
 * falling back to an empty time instead of throwing; a bare date has no
 * time of day to convert, so it's only reformatted.
 */
export function splitIsoDateTime(iso: string): { date: string; time: string } {
  if (!iso.includes("T")) {
    return { date: formatDanishDate(iso), time: "" };
  }
  const { date, time } = utcToDanishParts(iso);
  return { date: formatDanishDate(date), time };
}

/**
 * "dd.mm.yyyy" -> "dd/mm" (drops the year). Used app-wide to show a compact
 * date in constrained spaces (table columns). Use it only where the full
 * date (with year) is also shown somewhere the user can reach by tapping,
 * e.g. the booking's details page — not as a hover tooltip (UI rules), and
 * never as the only copy of the date, since the year is genuinely useful
 * information, just not always space-affordable.
 */
export function shortDanishDate(danishDate: string): string {
  return danishDate.slice(0, 5).replace(".", "/");
}

/**
 * "dd/mm/yyyy HH.MM" -> "dd/mm HH:MM" (drops the year, and — since this is
 * what's actually shown to the user — converts the hour/minute separator
 * from "." to ":"). 2hire's raw wire-format timestamps (see
 * liveVehicleDataSource.ts's formatSignalTimestamp / the mock 2hire data)
 * use "." between hour/minute internally, matching their own API's own
 * convention, but that reads as a decimal point rather than a time
 * separator to a Danish (or most other locales') reader — same idea as
 * shortDanishDate, which likewise converts the internal wire format into
 * what's actually displayed rather than passing it through as-is.
 */
export function shortSignalTimestamp(fullTimestamp: string): string {
  const [datePart, timePart] = fullTimestamp.split(" ");
  const [day, month] = datePart.split("/");
  return `${day}/${month} ${timePart.replace(".", ":")}`;
}

/**
 * Rounds a "Kilometerstand" display value (distanceCovered — 2hire's wire
 * format, "N,NNN km", see liveVehicleDataSource.ts's formatDistanceMeters)
 * to a whole number of km, stripping any decimal fraction, and re-formats
 * the thousands grouping for a Danish reader: "." as the group separator,
 * not "," — 2hire's own wire format (and this function's own INPUT parsing
 * below) uses "," the way en-US does, which reads as a DECIMAL point to a
 * Danish reader instead of a thousands separator (confirmed: a real
 * "154,220 km" reading was misread as ~154.22 km before this fix). Returns
 * the input unchanged if it isn't in the expected "<number> km" shape (e.g.
 * "" for "no data yet").
 */
export function formatKilometerstand(distanceCovered: string): string {
  const match = distanceCovered.match(/^([\d.,]+)\s*km$/);
  if (!match) return distanceCovered;
  const numeric = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(numeric)) return distanceCovered;
  return `${Math.round(numeric).toLocaleString("da-DK")} km`;
}

/** Converts a raw BookingRow (DB column names, single ISO start/end strings) into the MappedBooking shape pages actually render. A null row.end (open-ended booking) stays null throughout — never passed to splitIsoDateTime. */
export function mapBookingRow(row: BookingRow): MappedBooking {
  const { date: startDate, time: start } = splitIsoDateTime(row.start);
  const endSplit = row.end !== null ? splitIsoDateTime(row.end) : null;
  return {
    id: row.booking_id,
    vehicle: row.vehicle_id,
    startDate,
    start,
    endDate: endSplit?.date ?? null,
    end: endSplit?.time ?? null,
    startIso: row.start,
    endIso: row.end,
    use: row.usage,
    userId: row.user_id,
    userEmail: row.user_profiles?.email ?? null,
    userIdent: row.user_profiles?.user_ident ?? null,
    userFullName: row.user_profiles?.full_name?.trim() || null,
    departmentId: row.department_id,
    isGuest: row.is_guest ?? false,
    guestName: (Array.isArray(row.booking_guests) ? row.booking_guests[0] : row.booking_guests)?.name ?? null,
  };
}

/**
 * Who a booking is for, as displayed in a "Bruger" column/row: "Drop-in:
 * ‹navn›" (or just "Drop-in" for a viewer who may not see the name) for a
 * drop-in, otherwise the user's Bruger-ID/email per `useUserIdent` (see
 * userAnsatId). Null when there's no user at all.
 */
export function bookingUserLabel(
  booking: { isGuest?: boolean; guestName?: string | null; userIdent: string | null; userEmail: string | null },
  useUserIdent: boolean,
): string | null {
  if (booking.isGuest) return dropInLabel(booking.guestName);
  return useUserIdent ? userAnsatId(booking) : booking.userEmail;
}

/** "Bruger-ID" display value for a booking's user (or any user_profiles-backed record) — userIdent when set, else userEmail, else null (e.g. userId itself was null). Single source of truth for this fallback so BookingDetailsPage/AllBookingsPage/ReservationPage don't each reimplement it. */
export function userAnsatId(user: { userIdent: string | null; userEmail: string | null }): string | null {
  return user.userIdent?.trim() ? user.userIdent.trim() : user.userEmail;
}

/** The minimal shape needed to check a booking against a vehicle/time-window — a vehicle's 2hire vehicleId plus its reserved start/end. A null end means the booking is open-ended (see BookingRow). booking_id is optional (omitted by existing callers/tests that never needed it) — when present, it lets a caller exclude one specific booking from the check, e.g. the booking being edited in the "Rediger reservation" flow, so it doesn't conflict with its own existing slot. */
export type BookingWindow = { booking_id?: string; vehicle_id: string; start: string; end: string | null };

/** The minimal shape needed to format a booking's period — already-split Danish date/time strings (see MappedBooking). A null endDate/end means the booking is open-ended. */
export type BookingPeriod = { startDate: string; start: string; endDate: string | null; end: string | null };

/**
 * Formats a booking's start/end as one compact period, omitting the
 * repeated date when both fall on the same day (e.g. "17.07.2026 22:45 -
 * 03:00" vs "17.07.2026 22:45 - 18.07.2026 03:00"). Pass `short: true` for
 * "dd/mm" dates instead of the full "dd.mm.yyyy" — pair that with the
 * default (full) call as a hover tooltip, rather than showing only the
 * short form. An open-ended booking (null endDate/end) renders as
 * "Start {start}" (was "Fra {start}" until 2026-12-23, user request; the
 * free-period "Fra …" in formatFreePeriod is a different fact and keeps it).
 */
export function formatBookingPeriod(period: BookingPeriod, short = false): string {
  const startDate = short ? shortDanishDate(period.startDate) : period.startDate;
  if (period.endDate === null || period.end === null) {
    return `Start ${startDate} ${period.start}`;
  }
  const endDate = short ? shortDanishDate(period.endDate) : period.endDate;
  return period.startDate === period.endDate
    ? `${startDate} ${period.start} - ${period.end}`
    : `${startDate} ${period.start} - ${endDate} ${period.end}`;
}

/**
 * The same period as formatBookingPeriod(period, true), split over two short
 * lines for the right side of a phone list row (ListCard, 2026-12-23):
 * ["09/07 08:00", "- 14:00"] on one day, ["09/07 22:45", "- 10/07 03:00"]
 * across days, ["Start", "09/07 08:00"] when open-ended: "Start" then sits
 * on the row's first line, beside the vehicle (user request 2026-12-23).
 */
export function bookingPeriodLines(period: BookingPeriod): [string, string] {
  const startDate = shortDanishDate(period.startDate);
  if (period.endDate === null || period.end === null) return ["Start", `${startDate} ${period.start}`];
  return period.startDate === period.endDate
    ? [`${startDate} ${period.start}`, `- ${period.end}`]
    : [`${startDate} ${period.start}`, `- ${shortDanishDate(period.endDate)} ${period.end}`];
}

// "Now", time arithmetic and every Danish-time conversion live in ./time.ts
// (the app-wide "all times are UTC" rule — see that file's header). The old
// wall-clock helpers (nowIsoString/isoPrefix/addMinutesToIso) are gone:
// booking start/end are real UTC instants now, compared numerically.

/**
 * A vehicle is available for a requested period if it has no bookings at all,
 * or every one of its bookings lies entirely outside that period (no overlap).
 * Bookings that merely touch the requested period (one ends exactly when the
 * other starts) do not count as a conflict, so back-to-back reservations are
 * allowed. An open-ended booking (b.end === null) can never satisfy "ends
 * before the requested period starts" — it occupies the vehicle for all time
 * from its start onward, so the only way to be available around it is for
 * the requested period to end at or before that booking starts.
 *
 * reservationEnd being null is genuinely ambiguous on its own — it means
 * either "no period picked yet" (nothing to check) or "Ingen sluttid", an
 * intentionally open-ended REQUEST (occupies the vehicle for all time from
 * reservationStart onward, so any existing booking must have ALREADY ended
 * by then to not conflict — same reasoning as an open-ended booking above,
 * just from the other side). reservationStart alone disambiguates this: it's
 * only ever null before the form has a start time at all, at which point
 * there's nothing meaningful to check yet either way — so ONLY a missing
 * start short-circuits to "available", never a missing end on its own. (A
 * previous version returned true whenever EITHER was null, which silently
 * treated every vehicle as available the moment "Ingen sluttid" was picked,
 * regardless of real conflicts — see AvailablePage.tsx's own bug report.)
 */
export function isVehicleAvailable(
  vehicleId: string,
  bookings: BookingWindow[],
  reservationStart: string | null,
  reservationEnd: string | null,
): boolean {
  if (!reservationStart) return true;

  const start = toUtcMs(reservationStart);
  const end = reservationEnd ? toUtcMs(reservationEnd) : null;
  const carBookings = bookings.filter((b) => b.vehicle_id === vehicleId);
  return carBookings.every((b) => (end !== null && toUtcMs(b.start) >= end) || (b.end !== null && toUtcMs(b.end) <= start));
}

/** A vehicle's free window either side of a reference period; a null bound means unbounded (no earlier/later booking constrains it). */
export type FreePeriod = { start: string | null; end: string | null };

/**
 * The free window surrounding a reference period: from the end of the nearest
 * earlier booking (or unbounded if none) to the start of the nearest later
 * booking (or unbounded if none). Returns null if the vehicle has no bookings
 * at all. Assumes none of the vehicle's bookings overlap the reference period
 * (i.e. the caller already confirmed availability via isVehicleAvailable).
 * An open-ended booking (b.end === null) can never be the "nearest earlier
 * ended booking" that bounds freeStart — it never ends — but it still bounds
 * freeEnd normally via its start, same as any other booking.
 */
export function computeFreePeriod(
  vehicleId: string,
  bookings: BookingWindow[],
  referenceStart: string,
  referenceEnd: string,
): FreePeriod | null {
  const carBookings = bookings.filter((b) => b.vehicle_id === vehicleId);
  if (carBookings.length === 0) return null;

  const refStart = toUtcMs(referenceStart);
  const refEnd = toUtcMs(referenceEnd);

  let freeStart: string | null = null;
  let freeEnd: string | null = null;

  for (const b of carBookings) {
    const bStart = toUtcMs(b.start);
    const bEnd = b.end !== null ? toUtcMs(b.end) : null;

    if (b.end !== null && bEnd !== null && bEnd <= refStart && (freeStart === null || bEnd > toUtcMs(freeStart))) {
      freeStart = b.end;
    }
    if (bStart >= refEnd && (freeEnd === null || bStart < toUtcMs(freeEnd))) {
      freeEnd = b.start;
    }
  }

  return { start: freeStart, end: freeEnd };
}

/** Formats one FreePeriod bound as "dd.mm.yyyy HH:mm" (or "dd/mm HH:mm" when `short`). */
function formatFreePeriodBound(iso: string, short: boolean): string {
  const { date, time } = splitIsoDateTime(iso);
  return `${short ? shortDanishDate(date) : date} ${time}`;
}

/**
 * Formats a FreePeriod for display. When start and end fall on the same day,
 * the end bound omits the (repeated) date and shows only the time. Pass
 * `short: true` for "dd/mm" dates instead of the full "dd.mm.yyyy" — pair
 * that with the default (full) call as a hover tooltip.
 */
export function formatFreePeriod(period: FreePeriod, short = false): string {
  if (period.start && period.end) {
    const sameDay = danishDayKey(period.start) === danishDayKey(period.end);
    const endFormatted = sameDay ? splitIsoDateTime(period.end).time : formatFreePeriodBound(period.end, short);
    return `${formatFreePeriodBound(period.start, short)} - ${endFormatted}`;
  }
  if (period.start) return `Fra ${formatFreePeriodBound(period.start, short)}`;
  if (period.end) return `Til ${formatFreePeriodBound(period.end, short)}`;
  return "—";
}

/** Minimal vehicle shape needed to render a "{plate}: {brand} {model}" label from a 2hire vehicleId. */
export type VehicleLookup = { vehicleId: string; plate: string; brand: string; model: string };

/**
 * Formats a "Køretøj" field as "{plate}: {brand} {model}", matching the
 * Available page's format. Falls back to just the raw vehicleId if it has no
 * match in the 2hire vehicle list (e.g. a real booking's vehicle isn't in the
 * mock data).
 */
export function formatVehicleLabel(vehicleId: string, vehicles: VehicleLookup[]): string {
  const match = vehicles.find((v) => v.vehicleId === vehicleId);
  return match ? `${match.plate}: ${match.brand} ${match.model}` : vehicleId;
}

/**
 * Formats the shared vehicle-identifier display used across every booking/
 * fleet list page and the "Køretøj:" detail rows — "{vehicle_ident} /
 * {number_plate}" when useVehicleIdent is true and vehicle_ident is
 * actually set, else just number_plate (or "—" if even that's missing).
 * Combines both rather than swapping between them (same design as
 * VehicleDetailsPage.tsx's own merged "Køretøj:" row) — a plate is always
 * shown, vehicle_ident only ever adds to it, never replaces it.
 */
export function formatVehicleIdentLabel(
  vehicleIdent: string | null | undefined,
  numberPlate: string | null | undefined,
  useVehicleIdent: boolean,
): string {
  const plate = numberPlate?.trim() || "—";
  const ident = vehicleIdent?.trim();
  return useVehicleIdent && ident ? `${ident} / ${plate}` : plate;
}

/** A single vehicle's live GPS fix. */
export type GpsPosition = { vehicleId: string; lat: number; lng: number };

/**
 * Resolves a booking's vehicleId directly to its live GPS position via the
 * 2hire GPS list. Returns null if there's no position for that vehicle, so
 * callers can fall back to a default position.
 */
export function resolveVehicleGpsPosition(vehicleId: string, positions: GpsPosition[]): { lat: number; lng: number } | null {
  const position = positions.find((p) => p.vehicleId === vehicleId);
  return position ? { lat: position.lat, lng: position.lng } : null;
}

/** The minimal shape needed to find a booking's chronological neighbors — its id plus raw ISO start/end (not MappedBooking's split display strings). A null end means the booking is open-ended; unused by this function itself (only start is read), kept nullable so callers can pass real booking data straight through without a cast. */
export type BookingNeighbor = { booking_id: string; start: string; end: string | null };

/**
 * Given a vehicle's other bookings and the current booking's id, returns the
 * bookings immediately before and after it in chronological order (or null
 * if there is none). Relies on the DB's booking-overlap exclusion constraint
 * to guarantee a vehicle's bookings never overlap, so sorting by start
 * yields a single well-defined sequence — same assumption computeFreePeriod
 * already relies on.
 */
export function findAdjacentBookings(
  vehicleBookings: BookingNeighbor[],
  currentBookingId: string,
): { previous: BookingNeighbor | null; next: BookingNeighbor | null } {
  const sorted = [...vehicleBookings].sort((a, b) => toUtcMs(a.start) - toUtcMs(b.start));
  const index = sorted.findIndex((b) => b.booking_id === currentBookingId);
  if (index === -1) return { previous: null, next: null };
  return { previous: sorted[index - 1] ?? null, next: sorted[index + 1] ?? null };
}

/**
 * How long after Slut the former booking holder may still Lås (and Blink)
 * the car when no next reservation has begun: 30 minutes. Without a cap the
 * last booking holder kept lock control forever (code review M7).
 */
export const LOCK_AFTER_END_GRACE_MS = 30 * 60_000;

/** Whether the Lås/Lås op buttons should be enabled, per computeLockButtonState. */
export type LockButtonState = { lockEnabled: boolean; unlockEnabled: boolean };

/**
 * Computes Lås/Lås op button activation for a regular user's own
 * reservation, per three rules:
 * 1) both buttons are only active from the reservation's start time,
 * 2) unlock is only active while THIS reservation is still current (started
 *    and not yet expired) AND the previous reservation (if any) has expired
 *    — whatever the app last recorded about the car's lock state, since
 *    that can't be known (the car can be locked/unlocked outside the app;
 *    user decision 2026-12-19: Lås and Lås op are always available within
 *    the reservation's timespan) — once this reservation itself has
 *    expired, unlock turns off immediately regardless of whether a next
 *    reservation has begun yet, so a former booking holder can't reclaim
 *    (unlock/locate) the vehicle after their own window closes,
 * 3) lock stays active after this reservation has expired until the next
 *    reservation (if any) begins, or LOCK_AFTER_END_GRACE_MS (30 min) after
 *    Slut, whichever comes first — deliberately more lenient than unlock's
 *    own expiry cutoff, since securing an available vehicle after your
 *    booking ends isn't a security concern the way unlocking one is, but
 *    capped so a former booking holder can't use the startspærre or Blink
 *    on the car indefinitely.
 * `now` and every booking bound are UTC ISO timestamps (see time.ts's
 * nowUtcIso), compared as real instants. An open-ended `booking` (end:
 * null) never expires, so rules 2/3 can never disable Unlock/Lock. An
 * open-ended `previous` never expires either, so it permanently blocks
 * Unlock (rule 2) — this shouldn't occur in practice (an open-ended booking
 * should make it impossible to create a later one for the same vehicle),
 * but is handled safely rather than assumed away.
 */
export function computeLockButtonState(
  now: string,
  booking: { start: string; end: string | null },
  previous: { end: string | null } | null,
  next: { start: string } | null,
): LockButtonState {
  const nowMs = toUtcMs(now);
  const started = nowMs >= toUtcMs(booking.start);
  const expired = booking.end !== null && nowMs >= toUtcMs(booking.end);
  const previousExpired = !previous || (previous.end !== null && nowMs >= toUtcMs(previous.end));
  const nextBegun = Boolean(next && nowMs >= toUtcMs(next.start));
  const graceOver = booking.end !== null && nowMs >= toUtcMs(booking.end) + LOCK_AFTER_END_GRACE_MS;

  return {
    lockEnabled: started && !(expired && (nextBegun || graceOver)),
    unlockEnabled: started && !expired && previousExpired,
  };
}

/**
 * The next instant (epoch ms) after `now` at which computeLockButtonState's
 * answer can change on its own: this booking's start, its Slut, Slut + the
 * lock grace, the previous booking's end, or the next booking's start —
 * whichever comes first. null when none lies ahead (the state is final).
 * Lets a page re-run the rules exactly then, so Lås/Lås op follow the clock
 * instead of waiting for a reload (code review M10).
 */
export function nextLockBoundaryMs(
  now: string,
  booking: { start: string; end: string | null },
  previous: { end: string | null } | null,
  next: { start: string } | null,
): number | null {
  const nowMs = toUtcMs(now);
  const candidates = [
    toUtcMs(booking.start),
    booking.end !== null ? toUtcMs(booking.end) : null,
    booking.end !== null ? toUtcMs(booking.end) + LOCK_AFTER_END_GRACE_MS : null,
    previous?.end ? toUtcMs(previous.end) : null,
    next ? toUtcMs(next.start) : null,
  ].filter((ms): ms is number => ms !== null && Number.isFinite(ms) && ms > nowMs);
  return candidates.length > 0 ? Math.min(...candidates) : null;
}

/** isMapVisible's margin either side of the booking: 15 minutes. */
const MAP_VISIBILITY_MARGIN_MS = 15 * 60_000;

/**
 * Whether a booking's map should be shown right now: from 15 minutes before
 * its start to 15 minutes after its end — matches BookingDetailsPage's map
 * visibility window. An open-ended booking (end: null) has no upper bound,
 * so the map stays visible indefinitely once the window opens. `now` and the
 * booking bounds are UTC ISO timestamps (see time.ts's nowUtcIso).
 */
export function isMapVisible(now: string, booking: { start: string; end: string | null }): boolean {
  const nowMs = toUtcMs(now);
  if (nowMs < toUtcMs(booking.start) - MAP_VISIBILITY_MARGIN_MS) return false;
  if (booking.end === null) return true;
  return nowMs <= toUtcMs(booking.end) + MAP_VISIBILITY_MARGIN_MS;
}

