import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { DropInGuestPanel } from "../components/DropInGuestPanel";
import { Button } from "../components/Button";
import { PageLoading } from "../components/PageLoading";
import { PageShell } from "../components/PageShell";
import { LeafletMap } from "../components/LeafletMap";
import { MapOverlayMessage } from "../components/MapOverlayMessage";
import { VehicleLockButtons } from "../components/VehicleLockButtons";
import { BlockedBadge } from "../components/BlockedBadge";
import { BookingTimeCard } from "../components/BookingTimeCard";
import { VehicleValueTile } from "../components/VehicleValueTile";
import { IconPopupButton } from "../components/IconPopupButton";
import { PadlockGlyph } from "../components/PadlockGlyph";
import {
  BatteryIcon,
  ChevronRightIcon,
  ClockIcon,
  FuelIcon,
  GaugeIcon,
  RouteIcon,
  ShieldCheckIcon,
  WifiIcon,
  WifiOffIcon,
} from "../components/LineIcons";
import { bookingsListPathForRole, isAnyAdmin, isReceptionist as isReceptionistRole } from "../lib/roles";
import { use2hireGPS, use2hireVehicle, useRefreshVehicles, useSetLiveTracking } from "../contexts/VehicleContext";
import {
  BOOKING_ID_COLUMN,
  BOOKINGS_SELECT_COLUMNS,
  formatKilometerstand,
  formatVehicleIdentLabel,
  isMapVisible,
  mapBookingRow,
  resolveVehicleGpsPosition,
  bookingUserLabel,
  type BookingRow,
} from "../lib/bookings";
import { bookingPhase, bookingTimeCardModel } from "../lib/bookingTimeCard";
import { formatDanishClock, formatDanishWeekdayDate, utcToDanishParts } from "../lib/time";
import { immobilizerIcon, immobilizerStatusText } from "../lib/immobilizer";
import { useNow } from "../hooks/useNow";
import { useDropInGuest } from "../hooks/useDropInGuest";
import { PageHeader } from "../components/PageHeader";
import { VehicleStatusIcons } from "../components/VehicleStatusIcons";
import { getVehicleHealthIssues } from "../lib/vehicleHealth";
import { useStaleSignalRefresh } from "../hooks/useStaleSignalRefresh";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useBookingLifecycle, type LifecycleBooking } from "../hooks/useBookingLifecycle";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useMapViewSnapshot } from "../hooks/useMapViewSnapshot";
import { useReloadPersistedBoolean } from "../hooks/useReloadPersistedBoolean";
import { supabase } from "../lib/supabase";
import { useReverseGeocode } from "../lib/geocode";
import { useWideLayoutActive } from "../hooks/useWideLayout";
import { ScrollArea } from "../components/ScrollArea";

/** A booking as passed in via router state from BookingsPage/AllBookingsPage, or fetched fresh by id below — a superset of useBookingLifecycle's own LifecycleBooking (the extra startDate/start/endDate/end fields are display strings this page's own formatBookingPeriod call below needs). */
export type BookingDetails = LifecycleBooking & {
  startDate: string;
  start: string;
  endDate: string | null;
  end: string | null;
};

/** Fallback map center used when the booked vehicle has no GPS fix. */
const DENMARK_CENTER = { lat: 56.2639, lng: 9.5018 };

/**
 * Reservation detail view ("/booking-details/:bookingId"), built to the
 * redesign spec in doc/reservationsdetaljer.md.
 *
 * Mobile-first, as on an iPhone, for every role and screen size (2026-12-21):
 * a phone-width column (PageShell) with the page title bar; a 200 px map area; then a white panel overlapping the map by 24 px
 * with a scrolling content area and a footer pinned to the bottom (hidden
 * when it has nothing to show).
 * - Content: title row (plate + online icon; make/model/km + startspærre
 *   icon; both icons open a tap pop-up), the time card (purpose, day pill,
 *   start/progress/end), three value tiles (Drivmiddel and Rækkevidde side
 *   by side, Batteri full width below), then the
 *   Bruger row (admins, normal booking) or the Gæst panel (staff, drop-in).
 * Wide format (the header's button on 768 px+ screens, useWideLayout.ts):
 *   admins get the map and the panel side by side, two wrapping columns, with
 *   the buttons at the bottom; other roles get the phone layout, wide.
 * - Footer: Send link igen / Tilbagekald link (staff, drop-in, while the
 *   link works), Rediger · Afslut · Slet, an offline hint, Lås / Lås op.
 *
 * Roles and states (§2, §4):
 * - A regular user and a receptionist see the map only from 15 minutes
 *   before start to 15 minutes after end (isMapVisible); otherwise a
 *   placeholder says when it starts, or that it has ended. Admins always see
 *   the map, with a Live switch, and data ages ("kl. HH:MM") on every value.
 * - Before start (non-admin): Lås/Lås op greyed out. After end: no Afslut,
 *   no Lås/Lås op and no Rediger/Slet, except admins keep Lås/Lås op and
 *   Rediger/Slet.
 * - Offline (vehicle not online): red online icon, greyed map, data ages on
 *   every value, and Lås/Lås op greyed out with a hint, for every role.
 * - Startspærre (since 2026-12-22) is the effect of Lås: on after FLEETii's
 *   last confirmed command was Lås ("stop"), off after Lås op/Frigiv
 *   ("start"); red when on, grey when off, neutral "ingen data" when no
 *   command is on record. The 12 V battery ("Batteri") is 2hire's external_voltage
 *   signal (since 2026-12-22), shown in volts with its data age.
 *
 * The screen itself is BookingDetailsView below. It is also the role "user"
 * home page: BookingPage.tsx ("/booking") picks the user's current or next
 * booking and shows it with this same view (one design for both, 2026-12-21).
 * A regular user also gets an "Alle dine reservationer" row to /bookings.
 *
 * This route wrapper only finds the booking: normally passed in via router
 * state (BookingsPage/AllBookingsPage/ReceptionPage), which skips a
 * round-trip; a direct URL/refresh/bookmark falls back to fetching it by the
 * :bookingId route param, redirecting to the viewer's bookings list if it
 * can't be found. Booking actions (cancel, finish, edit, lock) come from
 * useBookingLifecycle.
 */
export function BookingDetailsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { bookingId } = useParams<{ bookingId: string }>();
  const { profile } = useAuth();
  const stateBooking = (location.state as { booking?: BookingDetails } | null)?.booking ?? null;
  /** The booking as just read from the database: undefined until that read has answered, null if it no longer exists (or isn't visible). */
  const [fetchedBooking, setFetchedBooking] = useState<BookingDetails | null | undefined>(undefined);
  // Loading only while there is nothing to show yet: with stateBooking the
  // page renders it at once and swaps in the fresh row when it arrives.
  // Starts true whenever there's no stateBooking — starting false let a
  // direct URL load's "not found yet, and not loading" redirect-to-/bookings
  // effect below fire on the very first render, before the fetch had run.
  const [bookingLoading, setBookingLoading] = useState(!stateBooking);
  /**
   * The database row wins over the router state as soon as it has arrived
   * (code review M17): the state is a snapshot from the page we came from,
   * and after a refresh or a back-navigation it can be minutes or days old,
   * so Rediger/Opdater on it could write stale values over someone else's
   * change. The state only fills the gap until the fetch answers.
   */
  const booking = fetchedBooking !== undefined ? fetchedBooking : stateBooking;
  /** A receptionist sees only drop-in bookings here; anything else redirects to their list (the effect below). */
  const isReceptionist = isReceptionistRole(profile?.role);

  /** Always (re)reads the booking by id — on arrival, on a refresh, and whenever new router state arrives (e.g. after an edit) — so the page never keeps showing a stale snapshot. */
  useEffect(() => {
    if (!bookingId) return;

    let cancelled = false;
    setFetchedBooking(undefined);
    setBookingLoading(!stateBooking);
    void supabase
      .from("bookings")
      .select(BOOKINGS_SELECT_COLUMNS)
      .eq(BOOKING_ID_COLUMN, bookingId)
      .maybeSingle<BookingRow>()
      .then(({ data, error }) => {
        if (cancelled) return;
        // A failed read keeps whatever the router state showed rather than
        // treating the booking as gone (which would redirect away).
        if (error) {
          if (!stateBooking) setFetchedBooking(null);
        } else {
          setFetchedBooking(data ? mapBookingRow(data) : null);
        }
        setBookingLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [bookingId, stateBooking]);

  useEffect(() => {
    // "/bookings" is role "user" only — an admin/sysadm would get ForbiddenNotice there.
    // A receptionist is also sent back from any booking that isn't a drop-in.
    if ((!booking && !bookingLoading) || (booking && isReceptionist && !booking.isGuest)) {
      navigate(bookingsListPathForRole(profile?.role), { replace: true });
    }
  }, [booking, bookingLoading, navigate, isReceptionist, profile?.role]);

  if (!booking) {
    return bookingLoading ? <PageLoading label="Indlæser reservation…" /> : null;
  }
  // The effect above is redirecting a receptionist away from a normal booking.
  if (isReceptionist && !booking.isGuest) return null;

  // key: a different booking gets a fresh view, so per-vehicle state (Live, map view) never carries over.
  return <BookingDetailsView key={booking.id} booking={booking} title="Reservationsdetaljer" />;
}

/**
 * The reservation screen for one booking (see the doc comment above for the
 * layout, roles and states). Used by BookingDetailsPage
 * ("/booking-details/:bookingId", title "Reservationsdetaljer") and by
 * BookingPage ("/booking", the role "user" home page, title "Din
 * reservation").
 */
export function BookingDetailsView({ booking, title }: { booking: BookingDetails; title: string }) {
  const { profile } = useAuth();
  /** Whether the BOOKING's OWN department (not the admin viewer's ambient/header-selected afdelingId — an admin/sysadm viewing another department's booking would otherwise get that department's Bruger-ID/permission settings applied to this one) shows the Bruger-ID value (vs. plain E-mail) in the "Bruger:" row below — see useIdentSettings' own doc comment. Same pattern as AllBookingsPage.tsx/DepartmentPage.tsx: the label is always "Bruger", only the value source swaps — who a booking belongs to is core information, not an optional extra. */
  const { useUserIdent, useVehicleIdent } = useIdentSettings(booking?.departmentId ?? null);

  const vehicles = use2hireVehicle();
  /** The freshest live data for this booking's vehicle — re-derived every render from VehicleContext's `vehicles` (patched instantly by the "trip_detected" broadcast, see VehicleContext.tsx), unlike `booking` above which is a router-state/fetch-by-id snapshot frozen at whatever moment it was loaded. Used below for the Live-toggle default and its auto-stop-when-parked effect. Null until `vehicles` contains this vehicle. */
  const liveVehicle = vehicles.find((v) => v.vehicleId === booking?.vehicle) ?? null;
  const gpsPositions = use2hireGPS();
  /** The vehicle's OWN, always-current position — feeds the marker (via markerLat/markerLng below), deliberately NOT the map's own center — see stableCenter below. */
  const position = booking ? resolveVehicleGpsPosition(booking.vehicle, gpsPositions) : null;
  /**
   * The map's own center — deliberately NOT re-derived on every live
   * position update (same pattern as FleetManagementPage.tsx's own
   * stableCenter/VehicleDetailsPage.tsx's identical fix). Without this,
   * passing `position.lat`/`position.lng` straight into LeafletMap's
   * `lat`/`lng` props would change them on every single live GPS tick (the
   * "Live" toggle's broadcast — see VehicleContext.tsx), which LeafletMap
   * treats as a genuine recenter request and rebuilds the WHOLE map for —
   * including resetting the zoom back to whatever the `zoom` prop below
   * says, discarding any zoom level the admin had manually set.
   * `Boolean(position)` (rather than a vehicleId, which
   * resolveVehicleGpsPosition's return shape doesn't carry) is the
   * recompute trigger instead: it flips false -> true exactly once, the
   * moment a first GPS fix actually arrives, then stays true (so this
   * doesn't recompute again) for every later position-only update of that
   * same fix.
   */
  const stableCenter = useMemo(
    () => (position ? { lat: position.lat, lng: position.lng } : DENMARK_CENTER),
    // position.lat/position.lng deliberately excluded — see this constant's
    // own doc comment just above.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [booking?.vehicle, Boolean(position)],
  );
  /** The current time, ticking every 30 s, so the time card and the before/active/ended state move on by themselves. */
  const nowIso = useNow();
  const isAdmin = isAnyAdmin(profile?.role);
  /** Wide format (the header's button, 768 px+ screens): admins get the map and panel side by side, as before the mobile-first change (doc/reservationsdetaljer.md §2); everyone else gets the phone layout in a wide column. */
  const wideLayout = useWideLayoutActive();
  const adminDesktop = isAdmin && wideLayout;
  /** Health issues of this booking's vehicle for the status icon band in the vehicle's title row (user request 2026-12-27: the same band as the fleet table and Køretøjsdetaljer, see VehicleStatusIcons). Admin/sysadm only, like on Køretøjsdetaljer. Reads `liveVehicle` (not the booking snapshot) so it follows live signals; empty until the vehicle is loaded. */
  const healthIssues = isAdmin && liveVehicle ? getVehicleHealthIssues(liveVehicle, gpsPositions.find((g) => g.vehicleId === liveVehicle.vehicleId)?.updatedAtIso ?? null) : [];
  /** Re-reads a too-old signal from 2hire before settling on a warning, as on Køretøjsdetaljer (see useStaleSignalRefresh). */
  useStaleSignalRefresh(liveVehicle ? [{ vehicleId: liveVehicle.vehicleId, issues: healthIssues }] : []);
  /** The status icon band is shown (admin/sysadm, live data loaded); it then takes the connection icon's place. Kept as the narrowed vehicle so the JSX needs no non-null check. */
  const statusBandVehicle = isAdmin ? liveVehicle : null;
  const showStatusBand = statusBandVehicle !== null;
  /** The "receptionist" role (drop-in reservations only) sees only drop-in bookings here — anything else redirects to their list (see the effect below). On a drop-in booking they get the staff parts of this page: the Bruger row, the Gæst panel and Rediger/Slet. Lås/Lås op follows the guest's own window, not the admin override (set-vehicle-lock.mts checks the same). */
  const isReceptionist = isReceptionistRole(profile?.role);
  const isDropInStaff = isAdmin || (isReceptionist && Boolean(booking?.isGuest));
  /** admin/sysadm always see the map, regardless of the booking's own start/end window — only a regular user's own map is time-gated (see isMapVisible below) to the 15-minutes-before-start through 15-minutes-after-end window. */
  const mapVisible = isAdmin || (booking ? isMapVisible(nowIso, { start: booking.startIso, end: booking.endIso }) : false);
  /** Restores the map's pan/zoom across a browser refresh — see this hook's own doc comment for why that otherwise silently resets. Scoped to this booking's vehicle so refreshing on a different booking's page never shows a stale, unrelated vehicle's last-saved view. */
  const { savedView: savedMapView, onViewChange: handleMapViewChange } = useMapViewSnapshot(`booking-details-map:${booking?.vehicle ?? ""}`);
  /** Admin-only "Live" toggle on the map (see LeafletMap's liveToggle prop) — same push-based Realtime mechanism as FleetManagementPage.tsx's own Live toggle (see VehicleContext.tsx's useSetLiveTracking), just for this one vehicle: `position` above already re-derives live from gpsPositions on every render, so turning the shared broadcast listener on is all this page needs to do. Persisted across a genuine refresh via useReloadPersistedBoolean, same as FleetManagementPage's own liveEnabled — scoped to this booking's vehicle so refreshing on a different booking's page never inherits a stale on/off state. Defaults to ON when the vehicle is already mid-trip (2hire's live trip_detected signal, read from `liveVehicle` above rather than waiting on the `twoHireVehicle` destructured below since this hook call needs the value at mount, before that exists) — same reasoning as VehicleDetailsPage.tsx's identical default. Only evaluated once per mount (useState initializer), same caveat as there. */
  const [liveEnabled, setLiveEnabled] = useReloadPersistedBoolean(
    `booking-details-live:${booking?.vehicle ?? ""}`,
    liveVehicle?.tripDetected === "TRUE",
  );
  const setLiveTracking = useSetLiveTracking();
  /** Reverse-geocoded address of the vehicle's position, shown as a line at the bottom of the map area — see lib/geocode.ts's useReverseGeocode. Suppressed while Live is on: a driving vehicle's position changes on every broadcast tick, which would fire a lookup just as often; one fresh lookup fires automatically once Live turns off again. */
  const refreshVehicles = useRefreshVehicles();
  const { address, addressLoading } = useReverseGeocode(booking?.vehicle, position, mapVisible && !liveEnabled);
  /** Forces a fresh fleet refetch every time this page is opened (or :bookingId changes without a remount) — VehicleContext's allVehicles/gpsPositions are otherwise only fetched once per login session by default (see useRefreshVehicles' own doc comment in VehicleContext.tsx), so twoHireVehicle's fields below (Kilometerstand/Drivmiddelniveau, and the Live-toggle default above) could otherwise stay stale for the rest of the session. Same fix as VehicleDetailsPage.tsx's identical mount effect. */
  useEffect(() => {
    void refreshVehicles(booking.vehicle);
  }, [booking.id, booking.vehicle, refreshVehicles]);
  useEffect(() => {
    setLiveTracking(liveEnabled);
    if (liveEnabled) void refreshVehicles(booking.vehicle);
    return () => setLiveTracking(false);
  }, [liveEnabled, setLiveTracking, refreshVehicles, booking.vehicle]);
  /** Auto-stops Live the instant this vehicle's trip actually ENDS (trip_detected TRUE -> FALSE) while Live is on — see VehicleDetailsPage.tsx's identical effect for the full reasoning (only fires on that specific transition, tracked via prevTripDetectedRef, so manually turning Live on for an already-parked vehicle doesn't immediately switch it back off). Driven by VehicleContext's "trip_detected" broadcast patching `liveVehicle` live, no polling. */
  const prevTripDetectedRef = useRef(liveVehicle?.tripDetected);
  useEffect(() => {
    const previous = prevTripDetectedRef.current;
    const current = liveVehicle?.tripDetected;
    if (liveEnabled && previous === "TRUE" && current === "FALSE") {
      setLiveEnabled(false);
    }
    prevTripDetectedRef.current = current;
  }, [liveVehicle?.tripDetected, liveEnabled, setLiveEnabled]);

  const {
    twoHireVehicle,
    vehicleIdentInfo,
    userMayDeleteBooking,
    userMayEditBooking,
    isCancelling,
    showCancelConfirm,
    setShowCancelConfirm,
    isFinishing,
    showFinishConfirm,
    setShowFinishConfirm,
    canFinishBooking,
    handleFinishBooking,
    error,
    lockEnabled,
    unlockEnabled,
    lockStateLoading,
    setLock,
    lockError,
    lockConfirmationKey,
    triggerLockConfirmation,
    goToVehicleDetails,
    goToEditBooking,
    handleCancelBooking,
  } = useBookingLifecycle(booking, {
    // admin/sysadm always get both Lås/Lås op buttons enabled,
    // regardless of the booking's own window; everyone else follows the
    // booking's own window.
    isAdminLock: isAdmin,
    useUserIdent,
    userId: profile?.user_id,
    afdelingId: booking?.departmentId ?? null,
  });
  /** Where the booking is in time right now: before start, running, or ended (an open-ended booking never ends). */
  const phase = booking ? bookingPhase(booking.startIso, booking.endIso, nowIso) : "before";
  /** Rediger/Slet (doc/reservationsdetaljer.md §2): admins always; a receptionist on a drop-in booking until it ends; a regular user only when the department allows it (Tillad_rediger_reservation / Tillad_slet_reservation), and never after end. */
  const canShowDeleteButton = isAdmin || (phase !== "ended" && (isDropInStaff || (!isReceptionist && userMayDeleteBooking)));
  const canShowEditButton = isAdmin || (phase !== "ended" && (isDropInStaff || (!isReceptionist && userMayEditBooking)));
  /** Which lock command is in flight ("Låser…"/"Låser op…" on that button; both ignore taps meanwhile). */
  const [lockBusy, setLockBusy] = useState<"lock" | "unlock" | null>(null);
  /** Sends Lås (true) or Lås op (false) and shows the confirmation pop-up on success; a failure shows lockError in the footer. */
  const sendLock = async (nextLocked: boolean) => {
    setLockBusy(nextLocked ? "lock" : "unlock");
    const success = await setLock(nextLocked);
    setLockBusy(null);
    if (success) {
      triggerLockConfirmation(nextLocked ? "locked" : "unlocked");
      // Re-read the vehicle data, so the Startspærre icon shows the new state.
      void refreshVehicles(booking.vehicle);
    }
  };
  /** The drop-in guest (staff only), for the Gæst panel and the Send link igen / Tilbagekald link buttons. */
  const dropIn = useDropInGuest(booking?.id ?? "", booking?.endIso ?? null, Boolean(booking && isDropInStaff && booking.isGuest));
  /** Which icon pop-up is open (only one at a time, §3). */
  const [openPopup, setOpenPopup] = useState<"online" | "startspaerre" | null>(null);
  const closePopup = useCallback(() => setOpenPopup(null), []);

  const timeCard = bookingTimeCardModel(booking.startIso, booking.endIso, nowIso);
  /** Offline = the vehicle's last online signal says it isn't, or it has never sent one (as on the fleet pages and in lib/vehicleHealth.ts; a vehicle without any online signal used to show as online here — code review 2026-12-27, L10). Unknown, so not offline, until the vehicle data has loaded. */
  const neverOnline = Boolean(twoHireVehicle) && !twoHireVehicle?.onlineUpdatedAtIso;
  const offline = twoHireVehicle?.online === "FALSE" || neverOnline;
  /** Data ages ("kl. HH:MM") go on every value for admins, and for everyone while the vehicle is offline (UI rules). */
  const showTimes = isAdmin || offline;
  /** A signal time as "kl. HH:MM" ("7. sep. kl. HH:MM" when it isn't today), or null when unknown. */
  const clock = (iso: string | null | undefined) => (iso ? formatDanishClock(iso, nowIso) : null);

  /** Title row line 1: Køretøj-ID / Nummerplade when the department uses Køretøj-ID, else the plate. */
  const plate = vehicleIdentInfo
    ? formatVehicleIdentLabel(vehicleIdentInfo.vehicleIdent, vehicleIdentInfo.numberPlate, useVehicleIdent)
    : (twoHireVehicle?.plate ?? "—");
  /** Title row line 2: "{make model}". The mileage has its own Kilometer tile (user request 2026-12-23). */
  const subtitle = twoHireVehicle ? `${twoHireVehicle.brand} ${twoHireVehicle.model}`.trim() : "";
  /** Kilometer tile: the odometer, "12.345 km". */
  const kmValue = twoHireVehicle?.distanceCovered ? formatKilometerstand(twoHireVehicle.distanceCovered) : "—";
  const kmTime = showTimes ? clock(twoHireVehicle?.distanceCoveredUpdatedAtIso) : null;
  const offlineSince = clock(twoHireVehicle?.onlineFalseSinceIso ?? twoHireVehicle?.onlineUpdatedAtIso);
  const onlineMessage = neverOnline
    ? "Køretøjet har aldrig meldt sig online"
    : offline
    ? offlineSince
      ? `Køretøjet offline siden ${offlineSince}`
      : "Køretøjet er offline"
    : twoHireVehicle
      ? `Online · opdateret ${clock(twoHireVehicle.onlineUpdatedAtIso) ?? "—"}`
      : "Henter forbindelsesstatus…";
  /** Drivmiddel tile: "El · 82 %". */
  const fuelValue =
    [vehicleIdentInfo?.drivmiddel, twoHireVehicle?.autonomyPercentage?.replace(/%$/, " %")].filter(Boolean).join(" · ") || "—";
  const fuelTime = showTimes ? clock(twoHireVehicle?.autonomyPercentageUpdatedAtIso) : null;
  /** Startspærre icon (doc/reservationsdetaljer.md §3): on after Lås, off after Lås op (see the file comment). */
  const immobilizerActive = twoHireVehicle?.immobilizerActive ?? null;
  const immobilizerMessage = immobilizerStatusText(immobilizerActive, twoHireVehicle?.immobilizerUpdatedAtIso, nowIso);
  const immobilizerIconState = immobilizerIcon(immobilizerActive);
  /** Rækkevidde tile: remaining range, "174 km" (2hire's autonomy_meters signal). */
  const rangeValue = twoHireVehicle?.autonomyRange || "—";
  const rangeTime = showTimes ? clock(twoHireVehicle?.autonomyRangeUpdatedAtIso) : null;
  /** Batteri tile: the 12 V starter battery's voltage, "12,5 V" (2hire's external_voltage signal). */
  const batteryValue = twoHireVehicle?.externalVoltage || "—";
  const batteryTime = showTimes ? clock(twoHireVehicle?.externalVoltageUpdatedAtIso) : null;

  /** Lås/Lås op: shown throughout, except after end for non-admins; greyed out while the vehicle is offline, or when the rules don't allow either command now (a non-admin before start). */
  const showLockButtons = isAdmin || phase !== "ended";
  const lockButtonsDisabled = lockStateLoading || offline || (!lockEnabled && !unlockEnabled);
  const showOfflineHint = showLockButtons && offline;
  /** Send link igen / Tilbagekald link: staff on a drop-in booking, while the guest's link still works. */
  const showLinkRow = isDropInStaff && booking.isGuest && dropIn.canAct && phase !== "ended";
  /** Afslut only while the booking is running. */
  const showFinishButton = phase === "active";
  const actionCount = (showFinishButton ? 1 : 0) + (canShowEditButton ? 1 : 0) + (canShowDeleteButton ? 1 : 0);
  const showFooter = showLinkRow || actionCount > 0 || showLockButtons || Boolean(lockError);
  const lockConfirmationMessage =
    lockConfirmationKey === "unlocked" ? "Køretøjet er nu låst op. God tur" : lockConfirmationKey === "locked" ? "Køretøjet er nu låst" : null;

  /** The map, or the placeholder when a non-admin's map window is closed (§4). Shared by the phone and admin wide layouts; addressBottom lifts the address pill clear of the phone panel's overlap. */
  const renderMapArea = (addressBottom: string) =>
    mapVisible ? (
      <>
        {/* Offline: the map is greyed out (§4). */}
        <div className={`absolute inset-0 ${offline ? "opacity-70 grayscale-[60%]" : ""}`}>
          <LeafletMap
            lat={savedMapView?.lat ?? stableCenter.lat}
            lng={savedMapView?.lng ?? stableCenter.lng}
            zoom={savedMapView?.zoom ?? (position ? 17 : 7)}
            markerLat={position?.lat ?? DENMARK_CENTER.lat}
            markerLng={position?.lng ?? DENMARK_CENTER.lng}
            onViewChange={handleMapViewChange}
            showMarker={Boolean(position)}
            onMarkerClick={goToVehicleDetails}
            markerPopupTitle={twoHireVehicle?.plate ?? booking.vehicle}
            markerPopupLinkLabel="Vis køretøj"
            className="absolute inset-0"
            followMarker
            liveToggle={isAdmin ? { active: liveEnabled, onToggle: () => setLiveEnabled((prev) => !prev) } : undefined}
          />
        </div>
        {!position && <MapOverlayMessage>Der er ingen GPS position tilgængelig for dette køretøj</MapOverlayMessage>}
        {/* Admins: the small "Live" map button under the recenter button (LeafletMap's liveToggle) — a big pill switch top-right was too dominant (user 2026-12-23). */}
        {/* Address line at the bottom of the map; empty while Live is on. */}
        {position && !liveEnabled && (
          <div className={`pointer-events-none absolute inset-x-0 ${addressBottom} z-[1000] flex justify-center px-4`}>
            <span className="max-w-full truncate rounded-full bg-white/95 px-3 py-1 text-xs text-brand-600 shadow-sm">
              {addressLoading ? "Henter adresse…" : (address ?? "Ingen adresse fundet")}
            </span>
          </div>
        )}
      </>
    ) : (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-[#e9edf1] px-6 pb-7 text-center">
        <ClockIcon className="h-6 w-6 text-brand-500" />
        {phase === "before" ? (
          <>
            <p className="text-xl font-bold text-brand-900">{timeCard.caption}</p>
            <p className="text-sm leading-relaxed font-bold text-brand-700">
              <LockChip locked>Lås</LockChip> og <LockChip locked={false}>Lås op</LockChip> er først aktiv{" "}
              {formatDanishWeekdayDate(booking.startIso)}{" "}
              <span className="whitespace-nowrap">kl. {utcToDanishParts(booking.startIso).time}</span>
            </p>
          </>
        ) : (
          <p className="text-xl font-bold text-brand-900">Reservationen er afsluttet</p>
        )}
        <p className="text-xs text-brand-500">Kortet vises kun, mens reservationen er aktiv.</p>
      </div>
    );

  /** Panel content (§1.1–1.3 and §2): title row, time card, tiles, then the Bruger row or the Gæst panel, then any messages. */
  const content = (
    <>
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-2xl font-bold tracking-[0.02em] text-brand-900">{plate}</h2>
            {vehicleIdentInfo?.blocked && <BlockedBadge />}
          </div>
          {/* Right side of the vehicle's title row (user requests 2026-12-27): for an admin/sysadm the fleet table's status icon band (driving car, low battery, Startspærre, health "!"/offline — see VehicleStatusIcons), which replaces the connection icon since its offline icon says the same; everyone else keeps the connection icon. The connection icon also stands in for an admin until the vehicle's live data has loaded. */}
          {showStatusBand ? (
            <VehicleStatusIcons vehicle={statusBandVehicle} healthIssues={healthIssues} />
          ) : (
            <IconPopupButton
              label="Forbindelse"
              icon={offline ? <WifiOffIcon /> : <WifiIcon />}
              tone={offline ? "problem" : twoHireVehicle ? "accent" : "neutral"}
              message={onlineMessage}
              open={openPopup === "online"}
              onToggle={() => setOpenPopup((current) => (current === "online" ? null : "online"))}
              onClose={closePopup}
            />
          )}
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-sm text-brand-500">
            {subtitle || "—"}
          </p>
          {/* Startspærre icon: hidden while on, grey-filled when off, red-filled without data (immobilizerIcon, user decision 2026-12-23). Not shown when the status icon band above is (admin/sysadm): the band has its own Startspærre shield (user request 2026-12-27: it was shown twice). */}
          {!showStatusBand && immobilizerIconState !== "hidden" && (
            <IconPopupButton
              label="Startspærre"
              icon={<ShieldCheckIcon fill={immobilizerIconState} />}
              tone="neutral"
              message={immobilizerMessage}
              open={openPopup === "startspaerre"}
              onToggle={() => setOpenPopup((current) => (current === "startspaerre" ? null : "startspaerre"))}
              onClose={closePopup}
            />
          )}
        </div>
      </div>

      <BookingTimeCard purpose={booking.use} model={timeCard} />

      {/* Tiles in a 2×2 grid (user request 2026-12-23): Kilometer · Rækkevidde, then Drivmiddel · Batteri. */}
      <div className="grid grid-cols-2 gap-2">
        <VehicleValueTile label="Kilometer" updated={kmTime} value={kmValue} icon={<GaugeIcon />} />
        <VehicleValueTile label="Rækkevidde" updated={rangeTime} value={rangeValue} icon={<RouteIcon />} />
        <VehicleValueTile label="Drivmiddel" updated={fuelTime} value={fuelValue} icon={<FuelIcon />} />
        <VehicleValueTile label="Batteri" updated={batteryTime} value={batteryValue} icon={<BatteryIcon />} />
      </div>

      {isAdmin && !booking.isGuest && (
        <PanelLinkRow
          label="Bruger"
          value={booking.userFullName ?? bookingUserLabel(booking, useUserIdent) ?? "—"}
          to={booking.userId ? `/user-details/${booking.userId}` : null}
        />
      )}
      {/* A regular user's way to all their bookings (was the "Alle" button on the old home page). */}
      {profile?.role === "user" && <PanelLinkRow value="Alle dine reservationer" to="/bookings" />}
      {isDropInStaff && booking.isGuest && dropIn.guest && (
        <DropInGuestPanel
          name={dropIn.guest.name}
          phone={dropIn.guest.phone}
          email={dropIn.guest.email}
          linkSentIso={dropIn.guest.created_at}
          revokedIso={dropIn.guest.revoked_at}
          anonymized={Boolean(dropIn.guest.anonymized_at)}
          nowIso={nowIso}
        />
      )}
      {dropIn.loadError && <p className="text-sm text-red-700">Kunne ikke hente gæstens oplysninger: {dropIn.loadError}</p>}
      {dropIn.message && <p className={`text-sm ${dropIn.message.error ? "text-red-700" : "text-accent-700"}`}>{dropIn.message.text}</p>}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </>
  );

  /** Footer rows (§1.4): link buttons, Rediger · Afslut · Slet, offline hint, Lås / Lås op. */
  const footerRows = (
    <>
      {showLinkRow && (
        <div className="grid grid-cols-2 gap-[10px]">
          <Button variant="secondary" pill type="button" onClick={() => void dropIn.act("resend")} disabled={dropIn.busy !== null}>
            {dropIn.busy === "resend" ? "Sender…" : "Send link igen"}
          </Button>
          <Button variant="danger" pill type="button" onClick={() => dropIn.setConfirmRevoke(true)} disabled={dropIn.busy !== null}>
            Tilbagekald link
          </Button>
        </div>
      )}
      {actionCount > 0 && (
        <div className={`grid gap-[10px] ${actionCount === 3 ? "grid-cols-3" : actionCount === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
          {canShowEditButton && (
            <Button variant="secondary" pill type="button" onClick={goToEditBooking}>
              Rediger
            </Button>
          )}
          {showFinishButton && (
            <Button variant="secondary" pill type="button" onClick={() => setShowFinishConfirm(true)} disabled={!canFinishBooking || isFinishing}>
              {isFinishing ? "Afslutter…" : "Afslut"}
            </Button>
          )}
          {canShowDeleteButton && (
            <Button variant="danger" pill type="button" onClick={() => setShowCancelConfirm(true)} disabled={isCancelling}>
              {isCancelling ? "Sletter…" : "Slet"}
            </Button>
          )}
        </div>
      )}
      {showOfflineHint && <p className="text-center text-[13px] text-brand-500">Lås og lås op virker ikke lige nu, da bilen er offline</p>}
      {lockError && <p className="text-center text-[13px] text-red-700">{lockError}</p>}
      {showLockButtons && (
        <VehicleLockButtons
          onLock={() => void sendLock(true)}
          onUnlock={() => void sendLock(false)}
          disabled={lockButtonsDisabled}
          busy={lockBusy}
          confirmationMessage={lockConfirmationMessage}
        />
      )}
    </>
  );

  return (
    <>
      <PageShell>
        <PageHeader title={title} />

        {adminDesktop ? (
          /* Admin wide format (§2): two wrapping columns, the map wide and tall, the panel beside it with the buttons at its bottom. */
          <div className="flex min-h-0 flex-1 flex-wrap items-stretch gap-5 overflow-y-auto pt-5">
            <div className="relative isolate z-0 min-h-[640px] flex-[999_1_560px] overflow-hidden rounded-2xl">{renderMapArea("bottom-3")}</div>
            <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-[10px] rounded-2xl border border-brand-100 bg-white p-5">
              {content}
              <div className="mt-auto flex flex-col gap-2 pt-3">{footerRows}</div>
            </div>
          </div>
        ) : (
          /* Phone layout (§1): a 200 px map area, then a white panel overlapping it by 24 px with a scrolling content area and a footer pinned to the bottom. */
          <div className="flex min-h-0 flex-1 flex-col">
            {/* isolate + z-0 keep Leaflet's own high z-index panes underneath the overlapping panel. */}
            <div className="relative isolate z-0 h-[200px] shrink-0 overflow-hidden">{renderMapArea("bottom-[30px]")}</div>

            <div className="relative z-10 -mt-6 flex min-h-0 flex-1 flex-col rounded-[24px] bg-white shadow-[0_-6px_16px_rgba(12,29,47,0.08)]">
              <ScrollArea className="flex flex-col gap-[10px] px-5 pt-4 pb-4">{content}</ScrollArea>
              {showFooter && <div className="flex shrink-0 flex-col gap-2 border-t border-[#eef1f4] px-5 pt-2 pb-4">{footerRows}</div>}
            </div>
          </div>
        )}
      </PageShell>

      {showCancelConfirm && (
        <ConfirmDialog
          message="Er du sikker på, at du vil slette denne reservation?"
          onCancel={() => setShowCancelConfirm(false)}
          onConfirm={() => void handleCancelBooking()}
          isPending={isCancelling}
          confirmPendingLabel="Sletter…"
        />
      )}

      {showFinishConfirm && (
        <ConfirmDialog
          message="Er du sikker på, at du vil afslutte denne reservation nu? Køretøjet låses, og reservationen sættes til at slutte nu. Du kan således ikke efterfølgende genoptage brugen af køretøjet uden at der foreligger en ny reservation."
          onCancel={() => setShowFinishConfirm(false)}
          onConfirm={() => void handleFinishBooking()}
          isPending={isFinishing}
          confirmPendingLabel="Afslutter…"
        />
      )}

      {dropIn.confirmRevoke && (
        <ConfirmDialog
          message="Gæstens link holder op med at virke med det samme, og det kan ikke genåbnes. Vil du tilbagekalde linket?"
          onCancel={() => dropIn.setConfirmRevoke(false)}
          onConfirm={() => void dropIn.act("revoke")}
          isPending={dropIn.busy === "revoke"}
          confirmPendingLabel="Tilbagekalder…"
        />
      )}
    </>
  );
}

/** A small grey "[🔒 Lås]" chip in the before-start placeholder's text (§4). */
function LockChip({ locked, children }: { locked: boolean; children: ReactNode }) {
  return (
    <span className="mx-0.5 inline-flex items-center gap-1 rounded-lg bg-brand-200 px-1.5 py-0.5 align-middle text-[13px] font-semibold text-brand-500">
      <PadlockGlyph locked={locked} className="h-3 w-3" />
      {children}
    </span>
  );
}

/**
 * A full-width tappable row in the panel: an optional small label, a value,
 * and a chevron; without a link it is plain text. Used for the admin's Bruger
 * row (§2: "Bruger" + the user's name, opening the user's page) and the
 * regular user's "Alle dine reservationer" row.
 */
function PanelLinkRow({ label, value, to }: { label?: string; value: string; to: string | null }) {
  const inner = (
    <>
      <span className="flex min-w-0 flex-col">
        {label && <span className="text-xs text-brand-500">{label}</span>}
        <span className="truncate text-[15px] font-semibold text-brand-900">{value}</span>
      </span>
      {to && <ChevronRightIcon className="h-5 w-5 shrink-0 text-brand-500" />}
    </>
  );
  const className = "flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-brand-100 px-[14px] py-[10px]";
  return to ? (
    <Link to={to} className={className}>
      {inner}
    </Link>
  ) : (
    <div className={className}>{inner}</div>
  );
}
