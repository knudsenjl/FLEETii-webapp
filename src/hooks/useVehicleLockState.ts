// Shared "Lås/Lås op button state" logic for BookingDetailsPage.tsx and
// VehicleDetailsPage.tsx, so the fetch+compute work isn't duplicated between
// them. Fetches the vehicle's persisted virtual lock flag (see
// supabase/vehicle_signals_add_locked.sql for why it's virtual, not a real
// 2hire signal) plus the booking's two neighbours (M21), and applies the three
// button-activation rules via computeLockButtonState — only for a regular
// user with a relevant booking; admins always get both buttons enabled.
// The rules are re-run on their own at the next moment they can change
// (start, Slut, Slut + 30 min, the neighbours' bounds — see
// nextLockBoundaryMs) and whenever the page becomes visible again, so the
// buttons follow the clock without a reload (code review M10).
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import {
  computeLockButtonState,
  BOOKING_ID_COLUMN,
  nextLockBoundaryMs,
  VEHICLE_ID_COLUMN,
  type BookingNeighbor,
} from "../lib/bookings";
import { nowUtcIso } from "../lib/time";
import { callFunction } from "../lib/callFunction";

/** Longest single wait before the rules are re-run anyway: one hour. Keeps far-off boundaries clear of setTimeout's ~24.8-day overflow, which fires immediately. */
const LOCK_RECHECK_HORIZON_MS = 60 * 60_000;

/** The booking's neighbours on the same vehicle, as computeLockButtonState needs them. */
type LockNeighbours = { previous: { end: string | null } | null; next: { start: string } | null };

/** The current user's own reservation for this vehicle, if any — the context computeLockButtonState needs. A null endIso means the booking is open-ended (see bookings.ts's BookingRow doc comment), not "no booking" — don't treat it as missing context. */
export type VehicleLockBookingContext = { bookingId: string; startIso: string; endIso: string | null };

export type VehicleLockState = {
  /** null while still loading, or if the vehicle has no vehicle_signals row yet (treated as locked by default). */
  locked: boolean | null;
  lockEnabled: boolean;
  unlockEnabled: boolean;
  loading: boolean;
  /**
   * Persists a new lock state via set-vehicle-lock, then refreshes all
   * derived state. Updates `locked` OPTIMISTICALLY, before the request
   * resolves — reverted back to its prior value if the request fails, so
   * the button doesn't wait on the 2hire round-trip to visually respond to
   * a tap. Resolves true on success, false on failure (error is also set on
   * the returned state either way) — callers use this to know whether to
   * show a "now locked/unlocked" confirmation.
   *
   * `command` optionally overrides which real 2hire generic command is
   * actually sent (default: `locked ? "stop" : "start"`, i.e. the plain
   * Lås/Lås op mapping) — used by VehicleDetailsPage.tsx's "Frigiv
   * køretøj", which needs to send "start" (release the 2hire-side
   * immobilization) while still persisting `locked: true` (the normal
   * resting state for an available, not-currently-booked vehicle).
   */
  setLock: (locked: boolean, command?: "start" | "stop") => Promise<boolean>;
  error: string | null;
};

/**
 * `booking` is the regular user's own reservation for `vehicleId` (or null
 * if there isn't one relevant on this page) — the three activation rules
 * only apply when `isAdmin` is false AND `booking` is present; otherwise
 * both buttons report enabled for admins, or disabled (safe default) for a
 * regular user with no booking context.
 */
export function useVehicleLockState(
  vehicleId: string,
  booking: VehicleLockBookingContext | null,
  isAdmin: boolean,
): VehicleLockState {
  const [locked, setLocked] = useState<boolean | null>(null);
  const [lockEnabled, setLockEnabled] = useState(isAdmin);
  const [unlockEnabled, setUnlockEnabled] = useState(isAdmin);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Set by reload() for a regular user with a booking; null otherwise (no clock-driven re-runs needed). */
  const [neighbours, setNeighbours] = useState<LockNeighbours | null>(null);

  const bookingId = booking?.bookingId;
  const bookingStartIso = booking?.startIso;
  const bookingEndIso = booking?.endIso;

  const reload = useCallback(async () => {
    // vehicleId is "" on the very first render of every caller (booking/
    // vehicle data hasn't loaded yet) — vehicle_id is a uuid column on both
    // tables queried below, so an empty-string filter is guaranteed to fail
    // Postgres's uuid parsing (400 "invalid input syntax for type uuid").
    // Skip the round-trip entirely rather than firing it and discarding the
    // error; the real reload() fires moments later once vehicleId resolves
    // (see the deps below) and sets `loading` false itself once THAT
    // completes — `loading` is deliberately left untouched (still its
    // initial true) here rather than flipping false-then-true-again, since
    // there's nothing real to show either way until the real reload runs.
    if (!vehicleId) return;

    setLoading(true);

    // Only the booking's two neighbours on this vehicle, not its whole
    // history (code review M21): bookings never overlap, so the one starting
    // last before it and the one starting first after it are exactly what
    // findAdjacentBookings would pick. Skipped when the rules don't apply.
    const needsNeighbours = !isAdmin && Boolean(bookingId && bookingStartIso);
    const neighbourQuery = (direction: "previous" | "next") =>
      needsNeighbours && bookingId && bookingStartIso
        ? supabase
            .from("bookings")
            .select("booking_id, start, end")
            .eq(VEHICLE_ID_COLUMN, vehicleId)
            .neq(BOOKING_ID_COLUMN, bookingId)
            [direction === "previous" ? "lt" : "gt"]("start", bookingStartIso)
            .order("start", { ascending: direction === "next" })
            .limit(1)
            .returns<BookingNeighbor[]>()
        : Promise.resolve({ data: [] as BookingNeighbor[], error: null });
    const [signalResult, previousResult, nextResult] = await Promise.all([
      supabase.from("vehicle_signals").select("locked").eq(VEHICLE_ID_COLUMN, vehicleId).maybeSingle<{ locked: boolean }>(),
      neighbourQuery("previous"),
      neighbourQuery("next"),
    ]);

    const currentLocked = signalResult.data?.locked ?? true;
    setLocked(currentLocked);

    if (isAdmin) {
      setNeighbours(null);
      setLockEnabled(true);
      setUnlockEnabled(true);
      setLoading(false);
      return;
    }

    if (!bookingId || !bookingStartIso) {
      setNeighbours(null);
      setLockEnabled(false);
      setUnlockEnabled(false);
      setLoading(false);
      return;
    }

    const previous = previousResult.data?.[0] ?? null;
    const next = nextResult.data?.[0] ?? null;
    const found: LockNeighbours = { previous: previous ? { end: previous.end } : null, next: next ? { start: next.start } : null };
    const state = computeLockButtonState(nowUtcIso(), { start: bookingStartIso, end: bookingEndIso ?? null }, found.previous, found.next);
    setNeighbours(found);
    setLockEnabled(state.lockEnabled);
    setUnlockEnabled(state.unlockEnabled);
    setLoading(false);
  }, [vehicleId, isAdmin, bookingId, bookingStartIso, bookingEndIso]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Clock-driven re-runs (M10): re-apply the rules at the next boundary and
  // when the page becomes visible again (a phone suspends timers while the
  // app is in the background). Uses the neighbours reload() last fetched —
  // no network round-trip, so the buttons don't flicker through `loading`.
  useEffect(() => {
    if (isAdmin || !neighbours || !bookingStartIso) return;
    const current = { start: bookingStartIso, end: bookingEndIso ?? null };
    let timer: number | undefined;
    const apply = () => {
      window.clearTimeout(timer);
      const now = nowUtcIso();
      const state = computeLockButtonState(now, current, neighbours.previous, neighbours.next);
      setLockEnabled(state.lockEnabled);
      setUnlockEnabled(state.unlockEnabled);
      const boundary = nextLockBoundaryMs(now, current, neighbours.previous, neighbours.next);
      if (boundary === null) return;
      // +250 ms so the re-run lands just past the boundary, not just before it.
      timer = window.setTimeout(apply, Math.min(boundary - Date.now() + 250, LOCK_RECHECK_HORIZON_MS));
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") apply();
    };
    apply();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isAdmin, neighbours, bookingStartIso, bookingEndIso]);

  const setLock = useCallback(
    async (nextLocked: boolean, command?: "start" | "stop") => {
      setError(null);
      // Optimistic flip: the real 2hire command + DB write below is a
      // network round-trip (can easily run 1-3s), and waiting for it before
      // updating `locked` made the button feel unresponsive. Flip it the
      // instant the tap is registered, then reconcile with the server —
      // reverting back to `previousLocked` if the request turns out to have
      // failed, or refreshing via reload() (which also recomputes
      // lockEnabled/unlockEnabled) once it's confirmed to have succeeded.
      const previousLocked = locked;
      setLocked(nextLocked);
      try {
        const response = await callFunction("set-vehicle-lock", { body: { vehicleId, locked: nextLocked, command } });

        const result = response.data as { error?: string };
        if (!response.ok) {
          setLocked(previousLocked);
          setError(result.error ?? "Kunne ikke opdatere lås-status.");
          return false;
        }
      } catch {
        setLocked(previousLocked);
        setError("Kunne ikke kontakte serveren. Prøv igen senere.");
        return false;
      }

      await reload();
      return true;
    },
    [vehicleId, reload, locked],
  );

  return { locked, lockEnabled, unlockEnabled, loading, setLock, error };
}
