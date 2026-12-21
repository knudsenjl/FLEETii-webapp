import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { use2hireVehicle } from "../contexts/VehicleContext";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { PageSection } from "../components/PageSection";
import { Button } from "../components/Button";
import { BlockedBadge } from "../components/BlockedBadge";
import { SectionHeading } from "../components/SectionHeading";
import { TableMessageRow } from "../components/TableMessageRow";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useVehicleIdentLookup } from "../hooks/useVehicleIdentLookup";
import { supabase } from "../lib/supabase";
import { STICKY_THEAD_CLASSNAME, TABLE_CLASSNAME } from "../lib/tableStyles";
import { BOOKINGS_SELECT_COLUMNS, formatBookingPeriod, formatVehicleIdentLabel, mapBookingRow, type BookingRow } from "../lib/bookings";
import { danishLocalToUtcIso, toUtcMs, utcMsToDanishParts } from "../lib/time";

type DropInBooking = ReturnType<typeof mapBookingRow>;

/** Where a drop-in stands right now, shown in the Status column. Compared as UTC instants (CLAUDE.md's time rules). */
function dropInStatus(booking: DropInBooking, nowMs: number): string {
  if (booking.endIso && toUtcMs(booking.endIso) <= nowMs) return "Afsluttet";
  if (toUtcMs(booking.startIso) <= nowMs) return "I gang";
  return "Kommende";
}

/**
 * The "receptionist" role's landing page ("/reception", 2026-12-08): their
 * department's drop-in reservations from today onwards — including ones that
 * already ended earlier today, so the front desk can see a car is back — and
 * a "NY DROP-IN RESERVATION" button (in its own pane below the list) into DropInGuestPage.tsx. Clicking a row
 * opens BookingDetailsPage, where a receptionist can edit or cancel the
 * drop-in, resend or revoke the guest's link, and lock/unlock within the
 * guest's window.
 *
 * Scope follows the header's Data Filter like every other page: the active
 * department (afdelingId), or all of the receptionist's departments when they
 * picked "Alle" (afdelingScopedToAllGrants). The DB only returns guest names
 * for the receptionist's own departments anyway (booking_guests' RLS).
 *
 * Always mobile-first, as on an iPhone, on every screen size (PageShell
 * `narrow`, 2026-12-21).
 */
export function ReceptionPage() {
  const { afdelingId, availableDepartments, afdelingScopedToAllGrants } = useAuth();
  const navigate = useNavigate();
  const vehicles = use2hireVehicle();
  const { useVehicleIdent } = useIdentSettings(afdelingId);
  const [bookings, setBookings] = useState<DropInBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** The department ids the list covers — see this component's doc comment. */
  const departmentIds = afdelingScopedToAllGrants
    ? availableDepartments.map((d) => d.department_id)
    : afdelingId
      ? [afdelingId]
      : [];
  const departmentKey = departmentIds.join(",");

  useEffect(() => {
    if (departmentIds.length === 0) {
      setBookings([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    // Start of today in Danish time, as a UTC instant — drop-ins that ended
    // earlier today stay on the list (status "Afsluttet").
    const today = utcMsToDanishParts(Date.now()).date;
    const startOfToday = danishLocalToUtcIso(today, "00:00");
    void supabase
      .from("bookings")
      .select(BOOKINGS_SELECT_COLUMNS)
      .eq("is_guest", true)
      .in("department_id", departmentIds)
      // A drop-in always has a Slut (create-drop-in-booking.mts requires one).
      .gte("end", startOfToday)
      .order("start", { ascending: true })
      .returns<BookingRow[]>()
      .then(({ data, error: fetchError }) => {
        if (cancelled) return;
        if (fetchError) setError(fetchError.message);
        else setBookings((data ?? []).map(mapBookingRow));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // departmentKey stands in for departmentIds, a new array every render.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [departmentKey]);

  /** Køretøj-ID/Reg.nr + blocked state per listed vehicle, same lookup as AllBookingsPage.tsx. */
  const identByVehicleId = useVehicleIdentLookup(bookings.map((b) => b.vehicle));
  const nowMs = Date.now();

  return (
    <PageShell minWidth0 narrow>
      <PageHeader title="Drop-in reservationer" />

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
        <PageSection>
          <div className="flex min-w-0 min-h-0 flex-1 flex-col gap-4">
            <SectionHeading>Drop-in reservationer – i dag og fremover</SectionHeading>

            <div className="flex min-w-0 max-h-[60vh] flex-col overflow-auto rounded-none border border-brand-100">
              {/* Same give-way layout as AllBookingsPage.tsx: Gæst clips with "…", the other columns shrink to their content. */}
              <table className={TABLE_CLASSNAME}>
                <thead className={STICKY_THEAD_CLASSNAME}>
                  <tr>
                    <th className="whitespace-nowrap border-b border-r border-brand-200 px-2 py-0.5 text-left">Gæst</th>
                    <th className="w-px whitespace-nowrap border-b border-r border-brand-200 px-2 py-0.5 text-left">Køretøj</th>
                    <th className="w-px whitespace-nowrap border-b border-r border-brand-200 px-2 py-0.5 text-left">Status</th>
                    <th className="w-px whitespace-nowrap border-b border-brand-200 px-2 py-0.5 text-right">Periode</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-100 bg-white">
                  {loading && <TableMessageRow colSpan={4}>Indlæser drop-in reservationer…</TableMessageRow>}
                  {!loading && error && (
                    <TableMessageRow colSpan={4} variant="error">
                      {error}
                    </TableMessageRow>
                  )}
                  {!loading && !error && bookings.length === 0 && (
                    <TableMessageRow colSpan={4}>Ingen drop-in reservationer i dag eller fremover.</TableMessageRow>
                  )}
                  {!loading &&
                    !error &&
                    bookings.map((booking, index) => {
                      const goToBooking = () => navigate(`/booking-details/${booking.id}`, { state: { booking } });
                      const twoHireVehicle = vehicles.find((v) => v.vehicleId === booking.vehicle);
                      const status = dropInStatus(booking, nowMs);
                      return (
                        <tr
                          key={booking.id}
                          role="button"
                          tabIndex={0}
                          onClick={goToBooking}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              goToBooking();
                            }
                          }}
                          className={`cursor-pointer transition ${
                            index % 2 === 1 ? "bg-brand-50/70 text-brand-700 hover:bg-brand-100" : "bg-white text-brand-700 hover:bg-brand-50"
                          } ${status === "Afsluttet" ? "text-brand-400" : ""}`}
                        >
                          <td className="max-w-0 truncate border-r border-brand-100 px-2 py-0.5" title={booking.guestName ?? undefined}>
                            {booking.guestName ?? "—"}
                          </td>
                          <td
                            className="w-px whitespace-nowrap border-r border-brand-100 px-2 py-0.5 font-medium"
                            title={twoHireVehicle ? `${twoHireVehicle.brand} ${twoHireVehicle.model}` : undefined}
                          >
                            {formatVehicleIdentLabel(
                              identByVehicleId[booking.vehicle]?.vehicleIdent,
                              identByVehicleId[booking.vehicle]?.numberPlate,
                              useVehicleIdent,
                            )}
                            {identByVehicleId[booking.vehicle]?.blocked && <BlockedBadge className="ml-2" />}
                          </td>
                          <td className={`whitespace-nowrap border-r border-brand-100 px-2 py-0.5 ${status === "I gang" ? "font-semibold text-accent-600" : ""}`}>
                            {status}
                          </td>
                          <td className="whitespace-nowrap px-2 py-0.5 text-right">{formatBookingPeriod(booking, true)}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </PageSection>

        <PageSection grow={false}>
          <Button variant="secondary" type="button" onClick={() => navigate("/drop-in")} className="w-full">
            NY DROP-IN RESERVATION
          </Button>
        </PageSection>
      </div>
    </PageShell>
  );
}
