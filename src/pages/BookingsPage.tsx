import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { use2hireVehicle } from "../contexts/VehicleContext";
import { PageHeader } from "../components/PageHeader";
import { SheetPanel } from "../components/SheetPanel";
import { Button } from "../components/Button";
import { ListCard, ListCardMessage, ListCardMeta, ListCardRow } from "../components/ListCard";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useVehicleIdentLookup } from "../hooks/useVehicleIdentLookup";
import { useScopeDisplayName } from "../hooks/useScopeDisplayName";
import { supabase } from "../lib/supabase";
import { PageShell } from "../components/PageShell";
import { InfoCard } from "../components/InfoCard";
import { isSettingTilladt } from "../lib/settings";
import {
  BOOKINGS_SELECT_COLUMNS,
  USER_ID_COLUMN,
  bookingPeriodLines,
  formatVehicleIdentLabel,
  mapBookingRow,
  type BookingRow,
} from "../lib/bookings";
import { nowUtcIso, toUtcMs } from "../lib/time";
import { pageTitle } from "../lib/pageTitle";

/** A booking as rendered on this page (see MappedBooking in lib/bookings.ts, which this mirrors). startIso/endIso are kept (unlike the original table-only version of this type) to drive the "Aktiv nu" badge below (UTC instants, compared numerically — see lib/time.ts). */
type Booking = {
  id: string;
  vehicle: string;
  startDate: string;
  start: string;
  endDate: string | null;
  end: string | null;
  startIso: string;
  endIso: string | null;
  use: string;
  userId: string | null;
  userEmail: string | null;
  departmentId: string | null;
};

/**
 * "My reservations" page ("/bookings", route-gated to role "user" via
 * requireRole — see App.tsx): the viewer's own upcoming bookings,
 * soonest-first, as a ListCard list in the Reservationsdetaljer panel
 * (redesigned 2026-12-23, same rows as AllBookingsPage's phone layout) —
 * tapping a row navigates straight to BookingDetailsPage (view/cancel a
 * booking from there); a teal "Aktiv nu" badge marks whichever one is
 * currently in progress (see isBookingActive below). Reached from
 * BookingDetailsPage's "Alle dine reservationer" row, and after creating a
 * booking. AllBookingsPage is the separate admin-only cross-department
 * equivalent —
 * admin/sysadm are routed there instead (see ConfirmPage.tsx), never
 * here, so this page no longer needs its own admin branch.
 */
export function BookingsPage() {
  const { session, profile, afdelingId, afdelingScopedToAllGrants, availableDepartments } = useAuth();
  const navigate = useNavigate();
  const vehicles = use2hireVehicle();
  const user = session?.user.id ?? "";
  const [activeBookings, setActiveBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** Header text below — "Reservationer i {name}" — see useScopeDisplayName's own doc comment. */
  const scopeName = useScopeDisplayName();
  /** activeBookings already spans every department the viewer has EVER had a booking under (the query itself has no department filter) — narrowed here to just the viewer's CURRENT department, or, while the header's own Afdeling "Alle" override is active, every department the viewer actually holds a grant for (availableDepartments) rather than every department they've merely ever had a stale booking under. Already sorted (the query orders by start ascending), so this filter alone keeps that order. */
  const relevantDepartmentIds = afdelingScopedToAllGrants ? new Set(availableDepartments.map((d) => d.department_id)) : new Set([afdelingId]);
  const departmentBookings = activeBookings.filter((b) => b.departmentId !== null && relevantDepartmentIds.has(b.departmentId));

  /** Whether afdelingId's department shows Køretøj-ID (vs. plain Reg.nr/number_plate) in the new first column below — see useIdentSettings' own doc comment. Same pattern as AllBookingsPage.tsx/FleetManagementPage.tsx. */
  const { useVehicleIdent } = useIdentSettings(afdelingId);
  /** The genuine Køretøj-ID/Reg.nr pair per listed booking's vehicle, keyed by vehicleId — fetched straight from vehicle_profiles rather than reusing vehicle.plate (see liveVehicleDataSource.ts's toVehicle2Hire), since that field is an UNGATED vehicle_ident-or-number_plate fallback. */
  const identByVehicleId = useVehicleIdentLookup(departmentBookings.map((b) => b.vehicle));

  /** Whether the viewer is allowed to create a new reservation, per Tillad_ny_reservation (admins always can, but they use AllBookingsPage instead — see this page's own doc comment). */
  const [userMayCreateBooking, setUserMayCreateBooking] = useState(false);
  const canShowNewBookingButton = userMayCreateBooking;

  useEffect(() => {
    void isSettingTilladt("Tillad_ny_reservation", profile?.user_id, afdelingId).then(setUserMayCreateBooking);
  }, [profile?.user_id, afdelingId]);

  /** Fetches every not-yet-ended booking belonging to the viewer and replaces `activeBookings`. Called on mount, whenever the user changes, and again after a cancellation. */
  const loadBookings = async () => {
    if (!user) {
      setActiveBookings([]);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    const { data, error: fetchError } = await supabase
      .from("bookings")
      .select(BOOKINGS_SELECT_COLUMNS)
      // "end >= now" OR "end is null" — a plain .gte() would silently drop
      // every open-ended booking, since NULL >= x is NULL/falsy in Postgres.
      .or(`end.gte.${nowUtcIso()},end.is.null`)
      .eq(USER_ID_COLUMN, user)
      .order("start", { ascending: true })
      .returns<BookingRow[]>();

    if (fetchError) {
      setError(fetchError.message);
      setLoading(false);
      return;
    }

    setActiveBookings((data ?? []).map(mapBookingRow));
    setLoading(false);
  };

  useEffect(() => {
    void loadBookings();
  }, [user]);

  /** Whether `booking` is the viewer's currently-active reservation (start <= now <= end, or end is null) — drives the "Aktiv nu" badge below. Compared as UTC instants (see lib/time.ts). */
  const isBookingActive = (booking: Booking) => {
    const nowMs = Date.now();
    const started = nowMs >= toUtcMs(booking.startIso);
    const expired = booking.endIso !== null && nowMs >= toUtcMs(booking.endIso);
    return started && !expired;
  };

  return (
    <PageShell allowWide={false}>
      {/* The department name is in the top title now (pageTitle), not in a second heading (user request 2026-12-23). */}
      <PageHeader compact title={pageTitle("Alle dine reservationer", scopeName)} />

      {/* Reservationsdetaljer look (user request 2026-12-23): the white panel with "Opret ny" (was "Opret reservation", user request 2026-12-23) pinned at the bottom (when the department allows it), and the reservations in the same card list as /allbookings — no card title (the page title says it); line 1 Køretøj (+ "Aktiv nu"), line 2 Model, the period at the right. */}
      <SheetPanel
        footer={
          canShowNewBookingButton ? (
            <Button pill variant="primary" type="button" onClick={() => navigate("/reservation")} className="w-full">
              Opret ny
            </Button>
          ) : undefined
        }
      >
        {!loading && !error && departmentBookings.length === 0 ? (
          // The empty state is a short explanation, not a list: centered in the panel. Same texts as BookingPage.tsx's own empty state.
          <div className="flex flex-1 flex-col items-center justify-center gap-2.5 py-3">
            <InfoCard>Du har ingen aktuelle eller kommende reservationer i denne afdeling.</InfoCard>
            <InfoCard>Hvis du har reservationer i en anden afdeling, så vælg denne afdeling i filteret øverst på denne side.</InfoCard>
            <InfoCard>
              {canShowNewBookingButton
                ? "Du kan lave en ny reservation ved at trykke på knappen nedenunder:"
                : "Anmod din administrator om at lave en reservation til dig."}
            </InfoCard>
          </div>
        ) : (
          <ListCard twoLine visibleRows="fill">
            {loading && <ListCardMessage>Indlæser reservationer…</ListCardMessage>}
            {!loading && error && <ListCardMessage error>{error}</ListCardMessage>}
            {!loading &&
              !error &&
              departmentBookings.map((booking) => {
                const twoHireVehicle = vehicles.find((v) => v.vehicleId === booking.vehicle);
                const ident = identByVehicleId[booking.vehicle];
                return (
                  <ListCardRow
                    key={booking.id}
                    label={formatVehicleIdentLabel(ident?.vehicleIdent, ident?.numberPlate, useVehicleIdent)}
                    sublabel={twoHireVehicle ? `${twoHireVehicle.brand} ${twoHireVehicle.model}` : "—"}
                    onClick={() => navigate(`/booking-details/${booking.id}`, { state: { booking } })}
                    badges={
                      <>
                        {isBookingActive(booking) && (
                          <span className="shrink-0 rounded-full bg-accent-100 px-2 py-0.5 text-[0.62rem] font-bold tracking-wide text-accent-700 uppercase">
                            Aktiv nu
                          </span>
                        )}
                        <ListCardMeta lines={bookingPeriodLines(booking)} />
                      </>
                    }
                  />
                );
              })}
          </ListCard>
        )}
      </SheetPanel>
    </PageShell>
  );
}
