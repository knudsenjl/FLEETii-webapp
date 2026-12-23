import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { BOOKINGS_SELECT_COLUMNS, DEPARTMENT_COLUMN, USER_ID_COLUMN, mapBookingRow, type BookingRow } from "../lib/bookings";
import { nowUtcIso } from "../lib/time";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { InfoCard } from "../components/InfoCard";
import { SheetPanel } from "../components/SheetPanel";
import { Button } from "../components/Button";
import { PageLoading } from "../components/PageLoading";
import { useScopeDisplayName } from "../hooks/useScopeDisplayName";
import { supabase } from "../lib/supabase";
import { isSettingTilladt } from "../lib/settings";
import { BookingDetailsView, type BookingDetails } from "./BookingDetailsPage";
import { pageTitle } from "../lib/pageTitle";

/**
 * Landing page for role "user" ("/booking", route-gated via requireRole —
 * see RootRoute in App.tsx): finds the viewer's OWN currently-active
 * booking, or if none, their soonest upcoming one — the same "end >= now OR
 * end is null, ordered by start ascending, take the first" query
 * BookingsPage.tsx's own query mirrors, just scoped to a single result,
 * ALSO scoped to the viewer's own current afdelingId (see the fetch effect's
 * own comment) — and shows it with the same redesigned reservation screen as
 * "/booking-details/:id" (BookingDetailsView in BookingDetailsPage.tsx), in
 * place, under the title "Din reservation". Merged into that screen on
 * 2026-12-21 (it used to have its own "hero card" layout): one design for
 * every role. The address stays "/booking", so picking another department in
 * the header's Data Filter re-runs the fetch and shows that department's
 * booking.
 *
 * With none found, shows the header and the white panel (2026-12-23, same as
 * BookingsPage.tsx's empty state) with centered info cards: one pointing at
 * picking a different department in the header's own "Data Filter" popup,
 * and one, gated by Tillad_ny_reservation (same setting/check as
 * BookingsPage.tsx's own), either pointing at asking an admin or at the
 * "Opret ny" button pinned at the panel's bottom (to "/reservation").
 */
export function BookingPage() {
  const navigate = useNavigate();
  const { session, profile, afdelingId, afdelingScopedToAllGrants, availableDepartments } = useAuth();
  /** Header text of the empty state — "Reservation i {name}" — see useScopeDisplayName's own doc comment. */
  const scopeName = useScopeDisplayName();
  const [booking, setBooking] = useState<BookingDetails | null>(null);
  const [bookingLoading, setBookingLoading] = useState(true);
  /** Whether the viewer is allowed to create a new reservation, per Tillad_ny_reservation — drives which of the two follow-up messages the no-booking empty state below shows (and whether it also offers an "Opret reservation" button). Same setting/pattern as BookingsPage.tsx's own identical check. */
  const [userMayCreateBooking, setUserMayCreateBooking] = useState(false);
  useEffect(() => {
    void isSettingTilladt("Tillad_ny_reservation", profile?.user_id, afdelingId).then(setUserMayCreateBooking);
  }, [profile?.user_id, afdelingId]);

  /** Finds the viewer's own currently-active booking, or failing that their soonest upcoming one — see this page's own doc comment for why (no bookingId to link from, unlike BookingDetailsPage.tsx). Same query BookingsPage.tsx's "Næste reservation" row uses (end >= now OR end is null, ordered by start ascending), just limited to the single first result and scoped to this viewer only (no admin cross-department branch — this page is reached only as role "user"'s landing page). */
  useEffect(() => {
    const userId = session?.user.id;
    if (!userId || !afdelingId) {
      setBookingLoading(false);
      return;
    }

    let cancelled = false;
    setBookingLoading(true);
    let query = supabase
      .from("bookings")
      .select(BOOKINGS_SELECT_COLUMNS)
      // "end >= now" OR "end is null" — a plain .gte() would silently drop
      // every open-ended booking, since NULL >= x is NULL/falsy in Postgres
      // (same reasoning as BookingsPage.tsx's identical query).
      .or(`end.gte.${nowUtcIso()},end.is.null`)
      // Scope to the viewer's OWN bookings only, same as BookingsPage.tsx's
      // identical query — without this, RLS alone decides which rows are
      // visible (department-wide, not just this user's), so the "earliest
      // upcoming" row picked here could be a DIFFERENT employee's booking
      // rather than the viewer's own.
      .eq(USER_ID_COLUMN, userId);
    // ALSO scope to the viewer's CURRENT department (or, while the header's
    // own Afdeling "Alle" override is active, every department the viewer
    // actually holds a grant for — see scopeName's own doc comment above),
    // matching BookingsPage.tsx's departmentBookings filter. A user can have
    // old bookings still on record under a department they've since moved
    // on from (e.g. after a transfer); without this, the earliest-starting
    // one of those could outrank a genuinely current booking in one of the
    // viewer's actual departments, since ordering is by start date alone.
    query = afdelingScopedToAllGrants
      ? query.in(
          DEPARTMENT_COLUMN,
          availableDepartments.map((d) => d.department_id),
        )
      : query.eq(DEPARTMENT_COLUMN, afdelingId);
    void query
      .order("start", { ascending: true })
      .limit(1)
      .returns<BookingRow[]>()
      .then(({ data }) => {
        if (cancelled) return;
        setBooking(data && data.length > 0 ? mapBookingRow(data[0]) : null);
        setBookingLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [session?.user.id, afdelingId, afdelingScopedToAllGrants, availableDepartments]);

  if (booking) {
    // key: another booking (e.g. after a Data Filter switch) gets a fresh view, so per-vehicle state never carries over.
    return <BookingDetailsView key={booking.id} booking={booking} title="Din reservation" />;
  }

  if (bookingLoading) {
    return <PageLoading label="Indlæser reservation…" />;
  }

  // No current/upcoming booking in the viewer's OWN active department —
  // stays on this page (rather than redirecting to "/bookings", the
  // original behavior here) with just the header live and centered white
  // cards: an explanation pointing at the header's own "Data Filter" (if the
  // viewer holds more than one department grant, picking a different one
  // re-runs the fetch effect above), and — depending on
  // Tillad_ny_reservation — either a pointer to ask an admin, or an
  // "Opret reservation" entry point (same destination as BookingsPage.tsx's
  // own button; that one stays put there too, for creating an ADDITIONAL
  // reservation once the viewer already has one).
  return (
    <PageShell allowWide={false}>
      {/* The department name is in the top title now (pageTitle), not in a second heading (user request 2026-12-23). */}
      <PageHeader compact title={pageTitle("Din reservation", scopeName)} />
      {/* Reservationsdetaljer look (user request 2026-12-23), the same as BookingsPage.tsx's empty state: the white panel with the info texts centered and "Opret ny" pinned at the bottom (when Tillad_ny_reservation allows it). */}
      <SheetPanel
        footer={
          userMayCreateBooking ? (
            <Button pill variant="primary" type="button" onClick={() => navigate("/reservation")} className="w-full">
              Opret ny
            </Button>
          ) : undefined
        }
      >
        <div className="flex flex-1 flex-col items-center justify-center gap-2.5 py-3">
          <InfoCard>Du har ingen aktuelle eller kommende reservationer i denne afdeling.</InfoCard>
          <InfoCard>Hvis du har reservationer i en anden afdeling, så vælg denne afdeling i filteret øverst på denne side.</InfoCard>
          <InfoCard>
            {userMayCreateBooking
              ? "Du kan lave en ny reservation ved at trykke på knappen nedenunder:"
              : "Anmod din administrator om at lave en reservation til dig."}
          </InfoCard>
        </div>
      </SheetPanel>
    </PageShell>
  );
}
