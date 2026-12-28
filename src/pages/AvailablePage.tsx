import { useEffect, useMemo, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { supabase } from "../lib/supabase";
import { bookingsListPathForRole, isSysadm } from "../lib/roles";
import { isReservationFlowDone, reservationFlowIdOf } from "../lib/reservationFlow";
import { use2hireVehicle } from "../contexts/VehicleContext";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { SheetPanel } from "../components/SheetPanel";
import { ClockIcon } from "../components/LineIcons";
import { STICKY_THEAD_CLASSNAME, TABLE_CLASSNAME } from "../lib/tableStyles";
import { Button } from "../components/Button";
import { TableMessageRow } from "../components/TableMessageRow";
import { ListCard, ListCardMessage, ListCardMeta, ListCardRow } from "../components/ListCard";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useVehicleIdentLookup } from "../hooks/useVehicleIdentLookup";
import {
  computeFreePeriod,
  formatFreePeriod,
  formatVehicleIdentLabel,
  isVehicleAvailable,
  type BookingWindow,
} from "../lib/bookings";
import { danishDayKey, formatDanishDateTimeShort, nowUtcIso, utcToDanishParts } from "../lib/time";
import { chunkIds, fetchAvailabilityWindows } from "../lib/bookingWindows";
import { isLostDropInFlow } from "../lib/dropIn";
import { useWideLayoutActive } from "../hooks/useWideLayout";
import { ClickableTableRow } from "../components/ClickableTableRow";


/** A vehicle available for the requested period, plus a human-readable description of its free window (short "dd/mm" dates). */
type AvailableVehicle = {
  id: string;
  vehicle: string;
  plate: string;
  ledigPeriode: string;
};

/** A UTC ISO timestamp as Danish "HH:mm". */
function formatDanishTime(iso: string): string {
  return utcToDanishParts(iso).time;
}

/**
 * Step 2 of the booking flow ("/available"): given the department/period
 * chosen on ReservationPage (via router state), lists every department
 * vehicle that's free for that whole period, with its actual free window
 * either side. Selecting one and pressing "Reserver"/"Opdater" continues to
 * ConfirmPage — still no DB write at this point. When editing (editingBookingId
 * set), a "Fortryd" button sits alongside "Opdater" — no DB changes, just
 * back to the booking's own detail page, same as ReservationPage's own
 * "Fortryd".
 *
 * targetDepartmentId is what actually scopes availableVehicles — afdelingId
 * directly for a regular admin, or state.departmentId (ReservationPage's own
 * "Kunde/afdeling" pick) for a sysadm, who has no afdelingId of their
 * own. Carried through to ConfirmPage unchanged, which writes it as the
 * booking's department_id.
 */
export function AvailablePage() {
  /** Wide format chosen on a wide screen (useWideLayout.ts): the table instead of the phone card list. */
  const wide = useWideLayoutActive();
  const { afdelingId, profile, withCurrentScope } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as
    | {
        user?: string;
        userLabel?: string;
        use?: string;
        start?: string;
        end?: string;
        editingBookingId?: string;
        editingVehicleId?: string;
        /** The RESOLVED target department from ReservationPage — the sysadm-only "Kunde/afdeling" pick, or just afdelingId unchanged for every other role (see ReservationPage's own doc comment). Scopes availableVehicles below, and is carried through unchanged to ConfirmPage, which writes it as the booking's department_id. */
        departmentId?: string | null;
        /** Display-ready counterpart to departmentId — ConfirmPage's read-only "Kunde/afdeling" summary row. Purely pass-through here, same as userLabel. */
        departmentLabel?: string;
        /** Present only when this page was reached via a browser back-navigation from ConfirmPage — see the "Reserver"/"Opdater" button's own comment below. Restores the row the admin had picked, which a plain useState initializer would otherwise lose on remount. */
        selectedVehicleId?: string | null;
        /** Drop-in mode only (see ReservationPage's doc comment) — the key of the guest in lib/dropIn.ts's in-memory store (never the guest's details themselves, code review M22); purely pass-through to ConfirmPage. */
        dropInGuestKey?: string;
        /** Editing a drop-in booking — pass-through to ConfirmPage, which must then keep user_id NULL. */
        editingIsGuest?: boolean;
      }
    | null;
  const bruger = state?.user ?? "";
  const brugerLabel = state?.userLabel ?? "";
  const anvendelse = state?.use ?? "";
  const editingBookingId = state?.editingBookingId;
  /** UTC ISO timestamps from ReservationPage (see lib/time.ts) — only converted to Danish time for display below. */
  const reservationStart = state?.start ?? null;
  const reservationEnd = state?.end ?? null;
  /** For a sysadm, state.departmentId (ReservationPage's own "Kunde/afdeling" pick) is authoritative — they have no afdelingId of their own. Every other role keeps using afdelingId directly, unchanged. */
  const targetDepartmentId = isSysadm(profile?.role) ? (state?.departmentId ?? null) : afdelingId;

  const [bookings, setBookings] = useState<BookingWindow[]>([]);
  const [loadingBookings, setLoadingBookings] = useState(true);
  const [bookingsError, setBookingsError] = useState<string | null>(null);
  /** Vehicles an admin has blocked ("Bloker køretøj", vehicle_profiles.blocked_at) — never offered as Ledig. Loaded together with the bookings, so the list only appears once both are known. */
  const [blockedVehicleIds, setBlockedVehicleIds] = useState<Set<string>>(new Set());

  const twoHireVehicles = use2hireVehicle();
  // The booking being edited's own current vehicle bypasses the
  // department filter — it needs to stay selectable/visible here even if
  // it isn't in the editing admin's own department (e.g. the booking was
  // originally made under a different department context), otherwise
  // "Rediger reservation" can never keep (or even see) that vehicle. It's
  // still fully subject to the real availability check further down: if
  // the (possibly just-edited) period now genuinely conflicts with a
  // different booking, it correctly won't show, same as any other
  // vehicle.
  const candidateVehicles = useMemo(
    () =>
      twoHireVehicles.filter(
        (v) =>
          (targetDepartmentId !== null && v.departmentIds.includes(targetDepartmentId)) ||
          v.vehicleId === state?.editingVehicleId,
      ),
    [twoHireVehicles, targetDepartmentId, state?.editingVehicleId],
  );
  /** The candidates' ids as one stable key, so the fetch below re-runs only when the set itself changes, not on every fleet refresh. */
  const candidateKey = candidateVehicles.map((v) => v.vehicleId).sort().join(",");

  // Only the bookings that can matter around the requested start, and only
  // on the vehicles this page can offer (code review 2026-12-27, L1), read in
  // full (see lib/bookingWindows.ts — the old unfiltered select was silently
  // capped at 1000 rows).
  const windowsStart = state?.start ?? null;
  useEffect(() => {
    let cancelled = false;
    const vehicleIds = candidateKey ? candidateKey.split(",") : [];
    const blockedQuery = Promise.all(
      chunkIds(vehicleIds).map((ids) =>
        supabase
          .from("vehicle_profiles")
          .select("vehicle_id")
          .in("vehicle_id", ids)
          .not("blocked_at", "is", null)
          .returns<{ vehicle_id: string }[]>()
          .then(({ data, error }) => {
            if (error) throw new Error(`Kunne ikke hente blokerede køretøjer: ${error.message}`);
            return (data ?? []).map((row) => row.vehicle_id);
          }),
      ),
    ).then((chunks) => new Set(chunks.flat()));
    Promise.all([fetchAvailabilityWindows(windowsStart ?? nowUtcIso(), vehicleIds), blockedQuery])
      .then(([rows, blocked]) => {
        if (cancelled) return;
        setBlockedVehicleIds(blocked);
        // Excludes the booking being edited (if any) from its own
        // availability/free-period check — otherwise a "Rediger
        // reservation" flow would always see its own current vehicle/time
        // slot as occupied, since the row hasn't been updated yet.
        setBookings(editingBookingId ? rows.filter((b) => b.booking_id !== editingBookingId) : rows);
        setLoadingBookings(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setBookingsError(error instanceof Error ? error.message : "Kunne ikke hente reservationer.");
        setLoadingBookings(false);
      });
    return () => {
      cancelled = true;
    };
  }, [editingBookingId, windowsStart, candidateKey]);

  const referenceStart = state?.start ?? nowUtcIso();
  const referenceEnd = state?.end ?? nowUtcIso();

  const availableVehicles: AvailableVehicle[] = candidateVehicles
    // A blocked vehicle is never offered — except the booking being edited's
    // own vehicle, so an admin can still change the times of a booking that
    // was already on it (the database refuses moving a booking ONTO a
    // blocked vehicle, see supabase/bookings_refuse_blocked_vehicle.sql).
    .filter((v) => !blockedVehicleIds.has(v.vehicleId) || v.vehicleId === state?.editingVehicleId)
    .filter((v) => isVehicleAvailable(v.vehicleId, bookings, state?.start ?? null, state?.end ?? null))
    .map((v) => {
      const freePeriod = computeFreePeriod(v.vehicleId, bookings, referenceStart, referenceEnd);
      return {
        id: v.vehicleId,
        vehicle: `${v.brand} ${v.model}`,
        plate: v.plate,
        ledigPeriode: freePeriod === null ? "Ingen bookinger" : formatFreePeriod(freePeriod, true),
      };
    });

  /** Whether afdelingId's department shows Køretøj-ID (vs. plain Reg.nr/number_plate) in the new first column below — see useIdentSettings' own doc comment. Same pattern as AllBookingsPage.tsx/BookingsPage.tsx. */
  const { useVehicleIdent } = useIdentSettings(afdelingId);
  /** The genuine Køretøj-ID/Reg.nr pair per listed vehicle, keyed by vehicleId — fetched straight from vehicle_profiles rather than reusing vehicle.plate (see liveVehicleDataSource.ts's toVehicle2Hire), since that field is an UNGATED vehicle_ident-or-number_plate fallback. */
  const identByVehicleId = useVehicleIdentLookup(availableVehicles.map((v) => v.id));

  /** Pre-selects the vehicle the booking being edited already had (see ReservationPage's "editing.vehicleId") — that vehicle bypasses the department filter above, and its own booking row is excluded from the conflict check, so it's guaranteed to show up as available here for its original period. state?.selectedVehicleId (present only after a browser back-navigation from ConfirmPage — see the "Reserver"/"Opdater" button below) wins over that, so a real pick the admin already made isn't silently replaced by the editing-default. Still just a plain initial value otherwise: the user can pick a different vehicle same as any other row. */
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(
    state?.selectedVehicleId ?? state?.editingVehicleId ?? null,
  );
  const selectedVehicle = availableVehicles.find((vehicle) => vehicle.id === selectedVehicleId) ?? null;

  // A drop-in flow whose guest details are gone from memory (the page was
  // reloaded — they are never kept in history, code review M22) starts over
  // on the guest form rather than carrying on as an ordinary booking.
  if (isLostDropInFlow(location.state)) {
    return <Navigate to="/drop-in" replace />;
  }
  // This pass through the flow already ended in a saved booking (Back after
  // Bekræft): offering vehicles again would make a duplicate (code review L8).
  if (isReservationFlowDone(reservationFlowIdOf(location.state))) {
    return <Navigate to={bookingsListPathForRole(profile?.role)} replace />;
  }

  return (
    <PageShell minWidth0>
      <PageHeader title="Ledige køretøjer" />

      {/* Reservationsdetaljer look (user request 2026-12-23): the white panel with the main button pinned at the bottom (Reserver, or Fortryd · Opdater when editing). Above the list, the requested period as one line with a clock icon. The list itself: the table in wide format, the card list on phones (see below). */}
      <SheetPanel
        footer={
          <div className={editingBookingId ? "grid grid-cols-2 gap-[10px]" : "flex flex-col"}>
            {editingBookingId && (
              <Button
                pill
                type="button"
                onClick={() => navigate(`/booking-details/${editingBookingId}`)}
                className="w-full"
              >
                Fortryd
              </Button>
            )}
            <Button
              pill
              variant="primary"
              type="button"
              disabled={!selectedVehicle}
              onClick={() => {
                if (!selectedVehicle) return;
                // Snapshot the picked vehicle onto THIS page's own
                // history entry (replace, not push) right before
                // navigating away — same fix as ReservationPage's
                // formSnapshot, so a browser back-navigation from
                // ConfirmPage doesn't lose the selection.
                navigate(location.pathname, { replace: true, state: { ...state, selectedVehicleId } });
                navigate("/confirm", {
                  state: withCurrentScope({
                    vehicle: selectedVehicle,
                    user: bruger,
                    userLabel: brugerLabel,
                    use: anvendelse,
                    start: state?.start,
                    end: state?.end,
                    editingBookingId,
                    departmentId: targetDepartmentId,
                    departmentLabel: state?.departmentLabel,
                    dropInGuestKey: state?.dropInGuestKey,
                    editingIsGuest: state?.editingIsGuest,
                    reservationFlowId: reservationFlowIdOf(location.state) ?? undefined,
                  }),
                });
              }}
              className="w-full"
            >
              {editingBookingId ? "Opdater" : "Reserver"}
            </Button>
          </div>
        }
      >
        {reservationStart && reservationEnd && (
          <p className="flex items-center gap-2 text-sm text-brand-700">
            <ClockIcon className="h-[18px] w-[18px] shrink-0 text-brand-500" />
            <span>
              {formatDanishDateTimeShort(reservationStart)} -{" "}
              {danishDayKey(reservationStart) === danishDayKey(reservationEnd)
                ? formatDanishTime(reservationEnd)
                : formatDanishDateTimeShort(reservationEnd)}
            </span>
          </p>
        )}

        {wide ? (
          <div className="flex min-w-0 min-h-0 flex-col overflow-auto rounded-none border border-brand-100">
            <table className={TABLE_CLASSNAME}>
              <thead className={STICKY_THEAD_CLASSNAME}>
                <tr>
                  <th className="w-px whitespace-nowrap border-b border-r border-brand-200 px-2 py-0.5 text-left">Køretøj</th>
                  {/* w-full: Model takes all the width Køretøj/Ledig periode leave over (they shrink to their own content) — paired with max-w-0 + truncate on its cells below, so a long model name clips with "…" instead of making the table scroll sideways. */}
                  <th className="w-full whitespace-nowrap border-b border-r border-brand-200 px-2 py-0.5 text-left">Model</th>
                  <th className="whitespace-nowrap border-b border-brand-200 px-2 py-0.5 text-center">Ledig periode</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100 bg-white">
                {loadingBookings && (
                  <TableMessageRow colSpan={3}>Henter ledige køretøjer…</TableMessageRow>
                )}
                {!loadingBookings && bookingsError && (
                  <TableMessageRow colSpan={3} variant="error">{bookingsError}</TableMessageRow>
                )}
                {!loadingBookings && !bookingsError && availableVehicles.length === 0 && (
                  <TableMessageRow colSpan={3}>Ingen ledige køretøjer.</TableMessageRow>
                )}
                {!loadingBookings &&
                  !bookingsError &&
                  availableVehicles.map((vehicle, index) => {
                    const selected = selectedVehicleId === vehicle.id;
                    return (
                      <ClickableTableRow key={vehicle.id} index={index} onActivate={() => setSelectedVehicleId(vehicle.id)} selected={selected}>
                        <td className="w-px whitespace-nowrap border-r border-brand-100 px-2 py-0.5 font-medium">
                          {formatVehicleIdentLabel(
                            identByVehicleId[vehicle.id]?.vehicleIdent,
                            identByVehicleId[vehicle.id]?.numberPlate,
                            useVehicleIdent,
                          )}
                        </td>
                        <td className="max-w-0 truncate border-r border-brand-100 px-2 py-0.5 font-medium">{vehicle.vehicle}</td>
                        <td className="whitespace-nowrap px-2 py-0.5 text-center">{vehicle.ledigPeriode}</td>
                      </ClickableTableRow>
                    );
                  })}
              </tbody>
            </table>
          </div>
        ) : (
          // Phone layout: the list layout from /admin's Kunder card (user request 2026-12-23: cards on phones, the table in wide format). No card title: the page title already says "Ledige køretøjer" (user request 2026-12-23). Line 1 Køretøj, line 2 Model, the free period at the right ("09/07 08:00" over "- 14:00"). A tap SELECTS the vehicle (tinted row) for the button below, as the table did.
          <ListCard twoLine visibleRows="fill">
            {loadingBookings && <ListCardMessage>Henter ledige køretøjer…</ListCardMessage>}
            {!loadingBookings && bookingsError && <ListCardMessage error>{bookingsError}</ListCardMessage>}
            {!loadingBookings && !bookingsError && availableVehicles.length === 0 && <ListCardMessage>Ingen ledige køretøjer.</ListCardMessage>}
            {!loadingBookings &&
              !bookingsError &&
              availableVehicles.map((vehicle) => {
                const [from, to] = vehicle.ledigPeriode.split(" - ");
                return (
                  <ListCardRow
                    key={vehicle.id}
                    label={formatVehicleIdentLabel(identByVehicleId[vehicle.id]?.vehicleIdent, identByVehicleId[vehicle.id]?.numberPlate, useVehicleIdent)}
                    sublabel={vehicle.vehicle || "—"}
                    selected={selectedVehicleId === vehicle.id}
                    onClick={() => setSelectedVehicleId(vehicle.id)}
                    badges={<ListCardMeta lines={[from, to ? `- ${to}` : ""]} />}
                  />
                );
              })}
          </ListCard>
        )}
      </SheetPanel>
    </PageShell>
  );
}
