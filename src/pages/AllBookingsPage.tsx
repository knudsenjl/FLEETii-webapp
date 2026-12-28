import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { isSysadm as isSysadmRole } from "../lib/roles";
import { use2hireVehicle } from "../contexts/VehicleContext";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { PageSection } from "../components/PageSection";
import { BlockedBadge } from "../components/BlockedBadge";
import { STICKY_THEAD_CLASSNAME, TABLE_CLASSNAME } from "../lib/tableStyles";
import { Button } from "../components/Button";
import { FieldInfoButton } from "../components/FieldInfoButton";
import { TableMessageRow } from "../components/TableMessageRow";
import { ListCard, ListCardMessage, ListCardMeta, ListCardRow } from "../components/ListCard";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useVehicleIdentLookup } from "../hooks/useVehicleIdentLookup";
import { useResetOnScopeChange } from "../hooks/useResetOnScopeChange";
import { supabase } from "../lib/supabase";
import {
  BOOKING_ID_COLUMN,
  BOOKINGS_SELECT_COLUMNS,
  DEPARTMENT_COLUMN,
  bookingPeriodLines,
  formatBookingPeriod,
  formatVehicleIdentLabel,
  formatVehicleLabel,
  mapBookingRow,
  type MappedBooking,
  bookingUserLabel,
  type BookingRow,
} from "../lib/bookings";
import { nowUtcIso } from "../lib/time";
import { fetchAllPages } from "../lib/bookingWindows";
import { useWideLayoutActive } from "../hooks/useWideLayout";
import { ClickableTableRow } from "../components/ClickableTableRow";

/** A booking as rendered on this page: lib/bookings.ts' MappedBooking (code review 2026-12-27, L23: was a hand-copied subset of it). */
type Booking = MappedBooking;

/**
 * Admin-only "Aktive reservationer" page ("/allbookings"): every upcoming
 * booking in the admin's department. Clicking a row navigates straight to
 * BookingDetailsPage (view/cancel a booking from there) — this page itself
 * is display/filter-only. This is the admin equivalent of BookingsPage
 * (which shows a regular user their own bookings, or an admin's own "next
 * booking" home view) — the two share most of their fetch/render logic but
 * haven't been consolidated into one component.
 *
 * A sysadm (no department of their own) sees every booking platform-wide by
 * default, narrowed by the page's Kunde/Afdeling choice (the title-bar
 * filter popup — see AuthContext's costumerId/afdelingId and
 * lib/pageScope.ts). A regular admin starts on their Hjemmeafdeling and can
 * pick another of their departments, or "Alle mine afdelinger", in the
 * title-bar dropdown. The
 * Bruger/Køretøj filters are also surfaced through that same header popup
 * (see PageHeaderFilterField) rather than a separate funnel popup of this
 * page's own — the state/option lists (departmentUsers/vehicleOptions
 * below) are still entirely this page's own, page-local and non-persisted.
 */
export function AllBookingsPage() {
  /** Wide format chosen on a wide screen (useWideLayout.ts): restore this page's wide-screen padding/button row from before the mobile-first change. */
  const wide = useWideLayoutActive();
  const { afdelingId, costumerId, availableDepartments, afdelingScopedToAllGrants, profile, withCurrentScope } = useAuth();
  /** A sysadm has no department of their own (platform-wide role) — for them alone, the Kunde/Afdeling filters below (not just the existing Bruger/Køretøj ones) actually narrow the list down, since bookingScope otherwise covers every booking platform-wide. */
  const isSysadm = isSysadmRole(profile?.role);
  const navigate = useNavigate();
  /** Whether afdelingId's department shows "Bruger-ID" (vs. plain "Bruger"/E-mail) in the filter, and combines Køretøj-ID into the "Køretøj" column below ("{ident} / {plate}" — see formatVehicleIdentLabel) rather than swapping to it — see useIdentSettings' own doc comment. Unlike every other gated row in the app, these never fully disappear when off: a booking's user/vehicle is core information, not an optional extra, so they revert to the pre-feature display instead (see the label/value swaps below). */
  const { useUserIdent, useVehicleIdent } = useIdentSettings(afdelingId);
  const vehicles = use2hireVehicle();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** The title bar's "?" pop-up. */
  const [infoOpen, setInfoOpen] = useState(false);

  const [users, setUsers] = useState<
    { user_id: string; email: string; user_ident: string | null; department_id: string | null }[]
  >([]);
  /** Page-local, transient (not persisted) — both surfaced inside PageHeader's title-bar filter popup as Bruger/Køretøj <select> fields rather than a separate funnel popup of this page's own; see PageHeaderFilterField's own doc comment. */
  const [filterUser, setFilterUser] = useState("");
  const [filterVehicle, setFilterVehicle] = useState("");
  /** Resets both back to "Alle" whenever the Kunde/Afdeling scope itself changes — a previously-picked Bruger/Køretøj almost certainly doesn't correspond to the NEW scope's bookings, so leaving them selected would silently show an empty or misleading result. Same reasoning/mechanism as VehiclesPage.tsx's/DepartmentPage.tsx's/FleetManagementPage.tsx's own identical resets, now shared — see useResetOnScopeChange's own doc comment. */
  useResetOnScopeChange([costumerId, afdelingId, afdelingScopedToAllGrants], () => {
    setFilterUser("");
    setFilterVehicle("");
  });
  /** A regular admin's own department ids (Hjemmeafdeling + grants, see user_departments_table.sql) — used for "Alle mine afdelinger" (afdelingScopedToAllGrants). */
  const grantedDepartmentIds = new Set(availableDepartments.map((d) => d.department_id));
  /** The same ids as a stable string, so the bookings fetch below re-runs only when the set really changes. */
  const grantedDepartmentKey = [...grantedDepartmentIds].sort().join(",");
  /**
   * Which bookings the page's scope covers, by the BOOKING's own
   * department_id (code review M13: it used to go by the vehicle's
   * departments, so with a vehicle shared between departments another
   * department's bookings were listed, and Rediger/Slet on them failed):
   *   * a specific Afdeling: that department,
   *   * a sysadm on a Kunde only: every department of that costumer,
   *   * a sysadm on "Alle": everything,
   *   * a regular admin on "Alle mine afdelinger": their own departments.
   */
  const bookingScope = useMemo<
    { kind: "all" } | { kind: "costumer"; costumerId: string } | { kind: "departments"; ids: string[] }
  >(() => {
    // afdelingScopedToAllGrants is never true for a sysadm (see AuthContext).
    if (afdelingScopedToAllGrants) return { kind: "departments", ids: grantedDepartmentKey ? grantedDepartmentKey.split(",") : [] };
    if (afdelingId) return { kind: "departments", ids: [afdelingId] };
    if (isSysadm) return costumerId ? { kind: "costumer", costumerId } : { kind: "all" };
    return { kind: "departments", ids: [] };
  }, [afdelingId, afdelingScopedToAllGrants, isSysadm, costumerId, grantedDepartmentKey]);
  const vehicleOptions = Array.from(new Set(bookings.map((b) => b.vehicle))).sort();
  const filteredBookings = bookings.filter(
    (b) => (!filterUser || b.userId === filterUser) && (!filterVehicle || b.vehicle === filterVehicle),
  );
  /** Drives the "Ingen reservationer matcher filteret." vs. "Ingen aktive reservationer." choice below — includes the Kunde/Afdeling scope actually narrowing something (not just the page-local Bruger/Køretøj filters), so a genuinely empty department doesn't read as "nothing exists at all" when a different Kunde/department might have plenty: for a sysadm, any Kunde/Afdeling pick narrower than fully unscoped "Alle"; for a regular admin, being narrowed to one specific department while holding more than one grant (their single-grant case has nowhere else to look, so "nothing exists" is already the correct read there). */
  const hasActiveFilter =
    Boolean(filterUser || filterVehicle) ||
    (isSysadm ? Boolean(costumerId || afdelingId) : !afdelingScopedToAllGrants && availableDepartments.length > 1);
  const departmentUsers = isSysadm
    ? users
    : users.filter((u) => (afdelingScopedToAllGrants ? grantedDepartmentIds.has(u.department_id ?? "") : u.department_id === afdelingId));

  // Re-fetches whenever the page's department changes (the title-bar
  // dropdown) — so the list (and the filter popover's "Bruger" dropdown
  // built from it below) never sticks to whichever department was shown on
  // mount; see DepartmentPage.tsx's identical fix.
  useEffect(() => {
    supabase
      .from("user_profiles")
      .select("user_id, email, user_ident, department_id")
      .is("deleted_at", null)
      // A sysadm's own department_id is at most a leftover scope pointer
      // from the retired Data Filter, never a real booking-relevant user —
      // without this, a sysadm who once switched scope would show up in the Bruger dropdown as
      // if they were a genuine user, same gap as DepartmentPage.tsx's own.
      .neq("role", "sysadm")
      .order("email")
      .then(({ data }) => {
        setUsers(
          (data ?? []).filter(
            (u): u is { user_id: string; email: string; user_ident: string | null; department_id: string | null } =>
              Boolean(u.email),
          ),
        );
      });
  }, [afdelingId]);

  /**
   * Fetches every not-yet-ended booking in bookingScope, filtered in the
   * database (not client-side) and read page by page (fetchAllPages), so
   * the list is complete past PostgREST's 1000-row cap (code review M13).
   * Re-runs whenever the scope changes; a slower answer for an earlier
   * scope is dropped.
   */
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    if (bookingScope.kind === "departments" && bookingScope.ids.length === 0) {
      setBookings([]);
      setLoading(false);
      return;
    }

    const nowIso = nowUtcIso();
    void fetchAllPages<BookingRow>((from, to) => {
      // A Kunde-only scope filters through the department's costumer (an
      // inner join, so bookings of other costumers' departments drop out).
      let query = supabase
        .from("bookings")
        .select(bookingScope.kind === "costumer" ? `${BOOKINGS_SELECT_COLUMNS}, departments!inner(costumer_id)` : BOOKINGS_SELECT_COLUMNS)
        // "end >= now" OR "end is null" — a plain .gte() would silently drop
        // every open-ended booking, since NULL >= x is NULL/falsy in Postgres.
        .or(`end.gte.${nowIso},end.is.null`);
      if (bookingScope.kind === "departments") query = query.in(DEPARTMENT_COLUMN, bookingScope.ids);
      if (bookingScope.kind === "costumer") query = query.eq("departments.costumer_id", bookingScope.costumerId);
      return query
        .order("start", { ascending: true })
        .order(BOOKING_ID_COLUMN, { ascending: true })
        .range(from, to)
        .returns<BookingRow[]>();
    })
      .then((rows) => {
        if (cancelled) return;
        setBookings(rows.map(mapBookingRow));
        setLoading(false);
      })
      .catch((fetchError: unknown) => {
        if (cancelled) return;
        setError(fetchError instanceof Error ? fetchError.message : String(fetchError));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [bookingScope]);

  /** The genuine Køretøj-ID/Reg.nr (number_plate) pair PLUS blocked-state per listed booking's vehicle, keyed by vehicleId — fetched straight from vehicle_profiles rather than reusing vehicle.plate (see liveVehicleDataSource.ts's toVehicle2Hire), since that field is an UNGATED vehicle_ident-or-number_plate fallback and the new first column below must respect useVehicleIdent. `blocked` (from blocked_at, see VehicleDetailsPage.tsx's "Bloker køretøj") drives the "Blokeret" badge next to that column. */
  const identByVehicleId = useVehicleIdentLookup(bookings.map((b) => b.vehicle));

  return (
    <PageShell minWidth0>
      <PageHeader
            title="Reservationer - Aktive"
            departmentPicker={{ allowAll: true }}
            titleAside={
              // "?" help, moved up from the list's own heading row (user request 2026-12-23). The shared FieldInfoButton (code review 2026-12-27, UI rules): opens on tap, closes on a second tap, a tap outside or Escape — it was a pop-up that vanished by itself after a few seconds.
              <div className="relative shrink-0">
                <FieldInfoButton
                  open={infoOpen}
                  onToggle={() => setInfoOpen((open) => !open)}
                  message="Vælg en af disse reservationer for at kunne se detaljer, rette reservationen, eller aflyse reservationen"
                  align="right"
                />
              </div>
            }
            brugerFilter={{
              label: useUserIdent ? "Bruger-ID" : "Bruger",
              value: filterUser,
              onChange: setFilterUser,
              options: departmentUsers.map((u) => ({
                value: u.user_id,
                label: (useUserIdent ? u.user_ident || u.email : u.email) ?? "—",
              })),
            }}
            koretoejFilter={{
              label: "Køretøj",
              value: filterVehicle,
              onChange: setFilterVehicle,
              options: vehicleOptions.map((v) => ({ value: v, label: formatVehicleLabel(v, vehicles) })),
            }}
          />

          <PageSection>
            <div className="flex min-w-0 min-h-0 flex-1 flex-col gap-4">
              {/* No second heading: the page title in the top bar says it (user request 2026-12-23). The "?" help button sits at the right end of that title bar (titleAside). */}

              {wide ? (
                <div className="flex min-w-0 max-h-[50vh] flex-col overflow-auto rounded-none border border-brand-100">
                  {/* Not table-fixed: Bruger/Køretøj (or Reg.nr)/Periode are all
                      w-px (shrink to their actual content — only meaningful
                      under table-layout:auto, table-fixed ignores content
                      entirely). Model has none of these — combined with
                      `max-w-0 truncate` on its cells (max-w-0 is what exempts
                      it from contributing its full intrinsic width to the
                      auto-layout algorithm — `truncate` alone does not, the
                      table then just grows and scrolls sideways), it absorbs
                      whatever space the others leave over and clips with "…",
                      same end result as the old table-fixed approach. */}
                  <table className={TABLE_CLASSNAME}>
                    <thead className={STICKY_THEAD_CLASSNAME}>
                      <tr>
                        <th className="w-px whitespace-nowrap border-b border-r border-brand-200 px-2 py-0.5 text-left">Bruger</th>
                        <th className="w-px whitespace-nowrap border-b border-r border-brand-200 px-2 py-0.5 text-left">Køretøj</th>
                        <th className="whitespace-nowrap border-b border-r border-brand-200 px-2 py-0.5 text-left">Model</th>
                        <th className="w-px whitespace-nowrap border-b border-brand-200 px-2 py-0.5 text-right">Periode</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-brand-100 bg-white">
                      {loading && (
                        <TableMessageRow colSpan={4}>Indlæser reservationer…</TableMessageRow>
                      )}
                      {!loading && error && (
                        <TableMessageRow colSpan={4} variant="error">{error}</TableMessageRow>
                      )}
                      {!loading && !error && filteredBookings.length === 0 && (
                        <TableMessageRow colSpan={4}>
                          {hasActiveFilter ? "Ingen reservationer matcher filteret." : "Ingen aktive reservationer."}
                        </TableMessageRow>
                      )}
                      {!loading &&
                        !error &&
                        filteredBookings.map((booking, index) => {
                          const goToBooking = () => navigate(`/booking-details/${booking.id}`, { state: { booking } });
                          const twoHireVehicle = vehicles.find((v) => v.vehicleId === booking.vehicle);
                          return (
                            <ClickableTableRow key={booking.id} index={index} onActivate={goToBooking}>
                              <td
                                className="whitespace-nowrap border-r border-brand-100 px-2 py-0.5"
                              >
                                {bookingUserLabel(booking, useUserIdent) ?? "—"}
                              </td>
                              <td className="w-px whitespace-nowrap border-r border-brand-100 px-2 py-0.5 font-medium">
                                {formatVehicleIdentLabel(
                                  identByVehicleId[booking.vehicle]?.vehicleIdent,
                                  identByVehicleId[booking.vehicle]?.numberPlate,
                                  useVehicleIdent,
                                )}
                                {identByVehicleId[booking.vehicle]?.blocked && (
                                  <BlockedBadge className="ml-2" />
                                )}
                              </td>
                              <td
                                className="max-w-0 truncate border-r border-brand-100 px-2 py-0.5 font-medium"
                              >
                                {twoHireVehicle ? `${twoHireVehicle.brand} ${twoHireVehicle.model}` : booking.vehicle}
                              </td>
                              <td className="whitespace-nowrap px-2 py-0.5 text-right">{formatBookingPeriod(booking, true)}</td>
                            </ClickableTableRow>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              ) : (
                // Phone layout: the list layout from /admin's Kunder card (user request 2026-12-23: cards on phones, the table in wide format). No card title: the page title already says "Reservationer" (user request 2026-12-23). Line 1 Køretøj (+ Blokeret), line 2 "Bruger · Model", the period at the right on two short lines.
                <ListCard twoLine visibleRows="fill">
                  {loading && <ListCardMessage>Indlæser reservationer…</ListCardMessage>}
                  {!loading && error && <ListCardMessage error>{error}</ListCardMessage>}
                  {!loading && !error && filteredBookings.length === 0 && (
                    <ListCardMessage>{hasActiveFilter ? "Ingen reservationer matcher filteret." : "Ingen aktive reservationer."}</ListCardMessage>
                  )}
                  {!loading &&
                    !error &&
                    filteredBookings.map((booking) => {
                      const twoHireVehicle = vehicles.find((v) => v.vehicleId === booking.vehicle);
                      const ident = identByVehicleId[booking.vehicle];
                      return (
                        <ListCardRow
                          key={booking.id}
                          label={formatVehicleIdentLabel(ident?.vehicleIdent, ident?.numberPlate, useVehicleIdent)}
                          sublabel={[bookingUserLabel(booking, useUserIdent) ?? "—", twoHireVehicle ? `${twoHireVehicle.brand} ${twoHireVehicle.model}` : ""]
                            .filter(Boolean)
                            .join(" · ")}
                          onClick={() => navigate(`/booking-details/${booking.id}`, { state: { booking } })}
                          badges={
                            <>
                              {ident?.blocked && <BlockedBadge />}
                              <ListCardMeta lines={bookingPeriodLines(booking)} />
                            </>
                          }
                        />
                      );
                    })}
                </ListCard>
              )}

              <div className={`flex flex-col gap-3 pt-2 ${wide ? "sm:flex-row sm:justify-end" : ""}`}>
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => navigate("/reservation", { state: withCurrentScope() })}
                  className="w-full"
                >
                  Opret reservation
                </Button>
              </div>
            </div>
          </PageSection>
    </PageShell>
  );
}
