import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { isAnyAdmin, isSysadm as isSysadmRole } from "../lib/roles";
import { use2hireGPS, use2hireVehicle, useRefreshVehicles, useSetLiveTracking, useVehiclesLoading } from "../contexts/VehicleContext";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/Button";
import { PageLoading } from "../components/PageLoading";
import { PageShell } from "../components/PageShell";
import { LeafletMap } from "../components/LeafletMap";
import { MapOverlayMessage } from "../components/MapOverlayMessage";
import { VehicleLockButtons } from "../components/VehicleLockButtons";
import { VehicleValueTile } from "../components/VehicleValueTile";
import { SheetPanel } from "../components/SheetPanel";
import { TileCard } from "../components/TileCard";
import { DetailRow } from "../components/DetailRow";
import { BatteryIcon, CarIcon, FuelIcon, GaugeIcon, RouteIcon } from "../components/LineIcons";
import { BlockedBadge } from "../components/BlockedBadge";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { VehicleStatusIcons } from "../components/VehicleStatusIcons";
import { useVehicleLockState, type VehicleLockBookingContext } from "../hooks/useVehicleLockState";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useMapViewSnapshot } from "../hooks/useMapViewSnapshot";
import { useReloadPersistedBoolean } from "../hooks/useReloadPersistedBoolean";
import { useTimedFlag } from "../hooks/useTimedFlag";
import { useNow } from "../hooks/useNow";
import { useWideLayoutActive } from "../hooks/useWideLayout";
import { formatKilometerstand, formatVehicleIdentLabel, toDisplayVehicle } from "../lib/bookings";
import { formatDanishClock } from "../lib/time";
import { useReverseGeocode } from "../lib/geocode";
import { supabase } from "../lib/supabase";
import { getVehicleHealthIssues } from "../lib/vehicleHealth";
import { useStaleSignalRefresh } from "../hooks/useStaleSignalRefresh";
import { callFunction } from "../lib/callFunction";
import { ScrollArea } from "../components/ScrollArea";

/** The DisplayVehicle shape (see toDisplayVehicle in lib/bookings.ts), as received via router state from whichever page navigated here (VehiclesPage, FleetManagementPage, BookingDetailsPage). */
type Vehicle = {
  vehicleId: string;
  vehicle: string;
  plate: string;
  department: string;
  status: string;
  version?: string;
  autonomyPercentage?: string;
  autonomyPercentageUpdatedAt?: string;
  autonomyPercentageUpdatedAtIso?: string | null;
  distanceCovered?: string;
  distanceCoveredUpdatedAt?: string;
  distanceCoveredUpdatedAtIso?: string | null;
  onlineUpdatedAt?: string;
  onlineUpdatedAtIso?: string | null;
  /** 2hire's live "trip_detected" signal ("TRUE"/"FALSE") — drives the driving-vehicle icon in the "Køretøj:" row below, same convention as BookingPage.tsx's hero-card car icon (see liveVehicleDataSource.ts's tripDetected mapping). */
  tripDetected?: string;
  tripDetectedUpdatedAtIso?: string | null;
  /** Inputs to lib/vehicleHealth.ts's trip-aware rule — see Vehicle2Hire's own doc comments. */
  online?: string;
  onlineFalseSinceIso?: string | null;
  lastTripStartIso?: string | null;
};

/** The regular user's own reservation for this vehicle, if reached via BookingDetailsPage's map marker — see useVehicleLockState. Only ever present for a non-admin; admin navigation paths (VehiclesPage, FleetManagementPage) don't pass one. */
type RouterBooking = { id: string; startIso: string; endIso: string | null };

/** A department this vehicle belongs to, as shown in the read-only Afdeling(er) row below. */
type VehicleDepartment = { department_id: string; name: string };

/** Raw shape of a vehicle_departments row as selected here, with the department's name embedded via FK. */
type VehicleDepartmentRow = { department_id: string; departments: { name: string } | null };

/** Raw shape of the vehicle_profiles row fetched here for its home department — just the scalar department_id, resolved to a name via a separate departments lookup (see the fetch effect below for why this isn't a single embedded query). */
type VehicleProfileHomeRow = { department_id: string | null };

/** Raw shape of the vehicle_profiles row fetched here for the genuine Nummerplade/vehicle_ident PLUS this vehicle's own department_id (for the useIdentSettings gate below) — see the numberPlate fetch effect below for why the plate part can't just reuse vehicle.plate. Piggybacks department_id, drivmiddel, and parking onto this same query rather than extra round-trips, since none of these are admin-gated at the FETCH level (unlike the vehicleDepartments/homeDepartmentName effect above, which skips entirely for a non-admin viewer) — parking is still only ever shown inside the admin-only block below, just fetched here for simplicity. */
type VehicleProfilePlateRow = {
  number_plate: string | null;
  vehicle_ident: string | null;
  department_id: string | null;
  drivmiddel: string | null;
  parking: string | null;
  blocked_at: string | null;
  /** The 2hire-board device's own identifier (its QR code, as scanned at registration — see 2hire-register-vehicle.mts) — shown in the "QR-kode:" row below, sysadm only. */
  iot_id: string | null;
  /** The human-readable label of the 2hire vehicle-configuration profile picked at registration (see vehicle_profiles_add_twohire_profile.sql) — shown in the "2hire-profil:" row below, sysadm only. */
  twohire_profile: string | null;
};

/** Fallback map center (Denmark) used when a vehicle has no GPS fix. */
const DENMARK_CENTER = { lat: 56.2639, lng: 9.5018 };

/**
 * Vehicle detail view ("/vehicle-details/:vehicleId"): plate, model, fuel
 * level, mileage, a read-only Afdeling(er) row (the departments this
 * vehicle belongs to, via vehicle_departments), an admin/sysadm-only
 * driving-vehicle icon + red "!" health button next to the
 * "Køretøjsdetaljer" heading (see lib/vehicleHealth.ts — same feature as
 * VehiclesPage.tsx's fleet table, replacing the old standalone Status row
 * removed 2026-09-11), and (admin-only) a map
 * showing its last known GPS position (or a
 * "no GPS available" overlay if none exists), plus (also admin-only)
 * "Rediger køretøj" (to HandleVehiclePage, where Afdeling(er) is actually
 * editable) and "Slet køretøj" (both moved here from VehiclesPage) — "Slet
 * køretøj" doesn't delete anything directly, it only sends FLEETii a
 * deletion request (see send-vehicle-deletion-request.mts/VehicleDeletePage.tsx),
 * mirroring "Opret køretøj"'s request-based flow in reverse. Normally
 * reached with the vehicle pre-filled via router state (VehiclesPage/
 * FleetManagementPage/BookingDetailsPage), which skips a round-trip; a
 * direct URL/refresh/bookmark — or PageHeader's own koretoejNavigate
 * quick-jump (AdminFrontpage.tsx/DepartmentDetailsPage.tsx), which navigates
 * here with a bare vehicleId and no state at all — falls back to looking the
 * :vehicleId route param up in VehicleContext's fleet list, forcing a fresh
 * refetch first (vehiclesRefreshed below) rather than trusting whatever
 * snapshot happened to already be cached from login time, before concluding
 * it's genuinely missing and redirecting to the fleet table (2026-09-14 fix:
 * the snapshot-trusting version raced ahead of that refetch, so a vehicle
 * absent from login's original snapshot — the common case for a quick-jump,
 * which pulls its option list straight from the DB rather than that
 * snapshot — bounced to /fleet-table every time, even after a hard refresh,
 * since that just re-ran the same race rather than fixing it). A regular
 * user can land here too (e.g. via their own booking's map
 * marker on BookingDetailsPage), so the map and both actions are gated on
 * profile.role rather than the route itself.
 *
 * Layout (redesigned 2026-12-23 in the BookingDetailsPage look): plate +
 * "make · årgang · km" title rows, Drivmiddel / Rækkevidde / Batteri tiles,
 * an admin-only "Detaljer" card (Afdeling(er), Hjemmeafdeling, P-plads, and
 * for a sysadm 2hire-device / QR-kode / 2hire-profil), then a footer with
 * Rediger · Bloker/Frigiv · Slet (admins) and Lås / Lås op (no lock status,
 * per the UI rules). Admins get the map: 200 px on top with the panel
 * overlapping it on a phone, side by side on a wide screen.
 */
export function VehicleDetailsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { vehicleId } = useParams<{ vehicleId: string }>();
  const { profile } = useAuth();
  // "admin OR sysadm" — same superset convention as ProtectedRoute's
  // own requireAdmin (App.tsx) and the server-side requireAdmin() helper;
  // this page has no requireAdmin route gate of its own (see doc comment
  // above), so it has to make this check itself.
  const isAdmin = isAnyAdmin(profile?.role);
  /** Stricter than isAdmin — gates the "QR-kode:"/"2hire-profil:" rows below, which a regular admin has no reason to see (2hire-board device internals, not fleet-management info). */
  const isSysadm = isSysadmRole(profile?.role);
  const state = location.state as { vehicle?: Vehicle; booking?: RouterBooking } | null;
  const stateVehicle = state?.vehicle ?? null;
  const booking = state?.booking ?? null;
  const allVehicles = use2hireVehicle();
  const vehiclesLoading = useVehiclesLoading();
  // Stored in state (rather than derived inline from allVehicles.find(...) +
  // toDisplayVehicle() on every render) so its reference stays stable once
  // set — toDisplayVehicle() builds a brand-new object every call, and an
  // inline derivation would hand a fresh `vehicle` reference to every effect
  // below on every single render, re-triggering the vehicleDepartments fetch
  // effect (which depends on [vehicle, isAdmin]) in an unnecessary loop.
  /** The vehicle as found in the fleet list: undefined until looked up, null if not there. */
  const [fetchedVehicle, setFetchedVehicle] = useState<Vehicle | null | undefined>(undefined);
  /**
   * The fleet-list entry wins over the router state once it has been looked
   * up after this page's own forced refetch (code review M17): the state is a
   * snapshot from the page we came from, possibly stale after a refresh or a
   * back-navigation. The state only fills the gap until then.
   */
  const vehicle = fetchedVehicle !== undefined ? fetchedVehicle : stateVehicle;
  /**
   * The freshest data VehicleContext currently has for this vehicle — unlike
   * `vehicle` above, which is either a router-state snapshot frozen at
   * whatever moment the admin clicked in from (VehiclesPage/
   * FleetManagementPage/BookingDetailsPage all pass `{ state: { vehicle } }`)
   * or, in the no-router-state fallback, a one-time fetch-by-id snapshot
   * (see the effect below) that's never re-synced afterward either.
   * allVehicles/use2hireVehicle() itself is ALSO only fetched once per
   * session by default (see useRefreshVehicles' own doc comment in
   * VehicleContext.tsx) — but the mount effect below now forces a fresh
   * refetch every time this page is opened, so `liveVehicle` becomes
   * genuinely current shortly after mount and stays reactive to it (unlike
   * `vehicle`, which would keep showing 2hire's trip_detected/online/etc.
   * signal values from however long ago the admin actually navigated here,
   * even after that refetch resolves). Used below for exactly the
   * time-sensitive bits: the driving-icon/health-check and the Live-toggle
   * default. Null until allVehicles contains this vehicle.
   */
  const liveVehicle = allVehicles.find((v) => v.vehicleId === vehicle?.vehicleId) ?? null;
  const gpsPositions = use2hireGPS();
  /** The vehicle's OWN, always-current position — feeds the marker (via markerLat/markerLng below), deliberately NOT the map's own center — see stableCenter below. */
  const position = gpsPositions.find((g) => g.vehicleId === vehicle?.vehicleId);
  /**
   * The map's own center — deliberately NOT re-derived on every live
   * position update (same pattern as FleetManagementPage.tsx's own
   * stableCenter). Without this, passing `position.lat`/`position.lng`
   * straight into LeafletMap's `lat`/`lng` props would change them on
   * every single live GPS tick (the "Live" toggle's broadcast — see
   * VehicleContext.tsx), which LeafletMap treats as a genuine recenter
   * request and rebuilds the WHOLE map for — including resetting the zoom
   * back to whatever the `zoom` prop below says, discarding any zoom level
   * the admin had manually set. `markerLat`/`markerLng` (fed `position`
   * directly, not this) is what actually tracks the live position — see
   * LeafletMap's own doc comment on how a change there just slides the
   * marker in place without touching the map's view at all.
   */
  const stableCenter = useMemo(
    () => (position ? { lat: position.lat, lng: position.lng } : DENMARK_CENTER),
    // position.lat/position.lng deliberately excluded — see this constant's
    // own doc comment just above.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [position?.vehicleId],
  );
  /** Restores the map's pan/zoom across a browser refresh — see this hook's own doc comment for why that otherwise silently resets. Scoped to this vehicle so refreshing on a different vehicle's page never shows a stale, unrelated vehicle's last-saved view. */
  const { savedView: savedMapView, onViewChange: handleMapViewChange } = useMapViewSnapshot(`vehicle-details-map:${vehicle?.vehicleId ?? ""}`);
  /** Admin-only "Live" toggle on the map (see LeafletMap's liveToggle prop) — same push-based Realtime mechanism as FleetManagementPage.tsx's own Live toggle (see VehicleContext.tsx's useSetLiveTracking), just for this one vehicle: `position` above already re-derives live from gpsPositions on every render, so turning the shared broadcast listener on is all this page needs to do. Persisted across a genuine refresh via useReloadPersistedBoolean, same as FleetManagementPage's own liveEnabled — scoped to this vehicle so refreshing on a different vehicle's page never inherits a stale on/off state. Defaults to ON when the vehicle is already mid-trip (2hire's live trip_detected signal, same one driving the header's CarGlyph icon above) — a driving vehicle's position is the one you'd actually want to watch move, so this saves the admin an extra click on the common "just clicked in from a moving vehicle" path; a parked vehicle still defaults off, same as before. Reads `liveVehicle` first (falling back to the possibly-stale `vehicle` only if allVehicles hasn't loaded this vehicle yet) so the default reflects the freshest data available AT MOUNT — still only evaluated once per mount (useState initializer), so it won't retroactively flip on once the mount effect's refetch below resolves; the toggle stays user-controlled from then on, same as the pre-existing reload-persistence behavior. */
  const [liveEnabled, setLiveEnabled] = useReloadPersistedBoolean(
    `vehicle-details-live:${vehicle?.vehicleId ?? ""}`,
    (liveVehicle?.tripDetected ?? vehicle?.tripDetected) === "TRUE",
  );
  const setLiveTracking = useSetLiveTracking();
  const refreshVehicles = useRefreshVehicles();
  /** True once THIS mount's refetch below has resolved — gates the "not found" redirect effect further down, so a vehicle that's genuinely in the DB but missing from allVehicles' possibly-stale, once-per-login snapshot (e.g. reached via PageHeader's koretoejNavigate quick-jump — AdminFrontpage.tsx/DepartmentDetailsPage.tsx — which navigates here with a bare vehicleId and no router-state vehicle object to fall back on, unlike every other entry point) gets one authoritative refetch before being declared missing, rather than bouncing to /fleet-table off a snapshot that simply hadn't caught up yet (2026-09-14 fix — confirmed reproducible: hard refresh alone didn't help, since a hard refresh re-runs this exact same race, not just clears a stale cache). Reset to false on every vehicleId change so switching between two vehicle-details pages in a row (browser back/forward, or picking a different quick-jump entry) re-arms this gate rather than reusing a stale "already refreshed" flag from the PREVIOUS vehicle. */
  const [vehiclesRefreshed, setVehiclesRefreshed] = useState(false);
  /** Forces a fresh fleet refetch every time this page is opened (or the :vehicleId changes without a remount) — see `liveVehicle`'s own doc comment above for why this is needed at all: otherwise this vehicle's trip_detected/online/etc. signals could be showing whatever they were at login (or the last refreshVehicles() call anywhere in the app), arbitrarily stale — and, per vehiclesRefreshed above, so the "not found" redirect effect further down has an authoritative answer instead of a possibly-stale snapshot. */
  useEffect(() => {
    setVehiclesRefreshed(false);
    let cancelled = false;
    void refreshVehicles(vehicleId).then(() => {
      if (!cancelled) setVehiclesRefreshed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [vehicleId, refreshVehicles]);
  useEffect(() => {
    setLiveTracking(liveEnabled);
    if (liveEnabled) void refreshVehicles(vehicleId);
    return () => setLiveTracking(false);
  }, [liveEnabled, setLiveTracking, refreshVehicles, vehicleId]);
  /**
   * Auto-stops the Live toggle the instant this vehicle's trip actually
   * ENDS (trip_detected TRUE -> FALSE) while Live is on — now driven by a
   * genuine push (VehicleContext.tsx's "trip_detected" broadcast handler
   * patches `allVehicles`/`liveVehicle` live, no polling). Deliberately
   * only fires on that specific transition (tracked via
   * prevTripDetectedRef), not just "whenever liveVehicle.tripDetected is
   * currently FALSE" — an admin should still be able to manually turn Live
   * on for an already-parked vehicle (e.g. just to watch its position)
   * without this immediately switching it back off.
   */
  const prevTripDetectedRef = useRef(liveVehicle?.tripDetected);
  useEffect(() => {
    const previous = prevTripDetectedRef.current;
    const current = liveVehicle?.tripDetected;
    if (liveEnabled && previous === "TRUE" && current === "FALSE") {
      setLiveEnabled(false);
    }
    prevTripDetectedRef.current = current;
  }, [liveVehicle?.tripDetected, liveEnabled, setLiveEnabled]);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  /** Whether a deletion request has been sent this session — hides "Slet køretøj" in favor of a confirmation message, so a duplicate request isn't one click away. Not persisted (mirrors NewVehiclePage.tsx's own `sent` state), since the vehicle itself is untouched until FLEETii fulfils the request. */
  const [deleteRequestSent, setDeleteRequestSent] = useState(false);

  const [showBlockConfirm, setShowBlockConfirm] = useState(false);
  const [isBlocking, setIsBlocking] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);

  const [vehicleDepartments, setVehicleDepartments] = useState<VehicleDepartment[]>([]);
  const [departmentsLoading, setDepartmentsLoading] = useState(true);
  const [departmentsError, setDepartmentsError] = useState<string | null>(null);
  /** vehicle_profiles.department_id's own name (see supabase/applied/add_vehicle_profiles_costumer_and_department_fk.sql) — null if not yet set for this vehicle. Replaces the old vestigial DisplayVehicle.department field (toDisplayVehicle hardcodes that to "—" always). */
  const [homeDepartmentName, setHomeDepartmentName] = useState<string | null>(null);
  /** The genuine Nummerplade (vehicle_profiles.number_plate) — fetched separately since vehicle.plate (see the Vehicle type above) is Køretøj-ID-or-Nummerplade-fallback (see liveVehicleDataSource.ts's toVehicle2Hire), so once a vehicle has a vehicle_ident set, the actual plate is otherwise nowhere on this page at all. */
  const [numberPlate, setNumberPlate] = useState<string | null>(null);
  /** The genuine vehicle_ident (see the merged "Køretøj:" row below) — fetched alongside numberPlate rather than reusing vehicle.plate, for the same reason numberPlate itself is: the combined "{ident} - {plate}" display needs both raw values, not the already-collapsed ident-or-plate fallback. */
  const [vehicleIdent, setVehicleIdent] = useState<string | null>(null);
  const [numberPlateLoading, setNumberPlateLoading] = useState(true);
  /** This vehicle's own home department_id — fetched alongside numberPlate below (see VehicleProfilePlateRow), independent of the admin-only vehicleDepartments/homeDepartmentName effect above so a non-admin viewer still resolves this for the useIdentSettings gate. */
  const [identDepartmentId, setIdentDepartmentId] = useState<string | null>(null);
  /** vehicle_profiles.drivmiddel — fetched alongside numberPlate below, shown in the "Drivmiddel:" row. */
  const [drivmiddel, setDrivmiddel] = useState<string | null>(null);
  /** vehicle_profiles.parking — fetched alongside numberPlate below, shown in the admin-only "P-plads:" row, last of the three (after "Afdeling(er):"/"Hjemmeafdeling:"). */
  const [parking, setParking] = useState<string | null>(null);
  /** vehicle_profiles.blocked_at — fetched alongside numberPlate below, non-null once "Bloker køretøj" has been used (see handleBlockVehicle). Drives the "Blokeret" badge next to the "Køretøj:" row. */
  const [blockedAt, setBlockedAt] = useState<string | null>(null);
  /** vehicle_profiles.iot_id — fetched alongside numberPlate below, shown in the sysadm-only "QR-kode:" row. */
  const [iotId, setIotId] = useState<string | null>(null);
  /** vehicle_profiles.twohire_profile — fetched alongside numberPlate below, shown in the sysadm-only "2hire-profil:" row. */
  const [twohireProfile, setTwohireProfile] = useState<string | null>(null);
  /** Reverse-geocoded address for the vehicle's current GPS position, shown in the full-width row below the map — see lib/geocode.ts's useReverseGeocode. Suppressed entirely while Live is on (`!liveEnabled`): a driving vehicle's position changes on every broadcast tick, which was firing a fresh reverse-geocode request just as often — pointless traffic for an address nobody's looking at mid-drive. useReverseGeocode's own `enabled` semantics already do exactly what's wanted here for free: address clears to null the instant Live turns on, and one fresh lookup fires automatically the instant Live turns back off (manually, or via the auto-stop-when-parked effect above) for wherever the vehicle actually ended up. */
  const { address, addressLoading } = useReverseGeocode(vehicle?.vehicleId, position, isAdmin && !liveEnabled);
  /** Whether this vehicle's own home department shows vehicle_ident at all in the merged "Køretøj:" row below — see useIdentSettings' own doc comment. */
  const { useVehicleIdent } = useIdentSettings(identDepartmentId);

  const bookingContext: VehicleLockBookingContext | null = booking
    ? { bookingId: booking.id, startIso: booking.startIso, endIso: booking.endIso }
    : null;
  const {
    lockEnabled,
    unlockEnabled,
    loading: lockStateLoading,
    setLock,
    error: lockError,
  } = useVehicleLockState(vehicle?.vehicleId ?? "", bookingContext, isAdmin);
  /** "Køretøjet er nu låst/låst op" confirmation shown for 3s right after a successful Lås/Lås op (see sendLock below). */
  const { activeKey: lockConfirmationKey, trigger: triggerLockConfirmation } = useTimedFlag();
  /** Which lock command is in flight ("Låser…"/"Låser op…" on that button; both ignore taps meanwhile). */
  const [lockBusy, setLockBusy] = useState<"lock" | "unlock" | null>(null);

  /** Fetch-by-id fallback for a direct URL/refresh/bookmark/quick-jump (no router state) — looks the :vehicleId up in VehicleContext's fleet list rather than issuing its own separate query (see useVehiclesLoading's doc comment for why vehiclesLoading matters here: allVehicles starts empty and this effect would otherwise resolve to "not found" before the context's own initial fetch has even finished). Re-runs as allVehicles updates, so once the mount effect above's own forced refetch resolves, a vehicle absent from the ORIGINAL (possibly stale) snapshot is picked up here automatically — the "not found" redirect effect below is what actually waits for that refetch (vehiclesRefreshed) before trusting a still-null result here as final. With router state (code review M17), the state is shown until that refetch has resolved, and then replaced ONCE by the refreshed entry (null = gone, which redirects); later live updates reach the page through liveVehicle instead, so `vehicle` doesn't change reference on every broadcast. */
  const settledVehicleIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!vehicleId || vehiclesLoading) return;
    if (vehiclesRefreshed) {
      if (stateVehicle && settledVehicleIdRef.current === vehicleId) return;
      settledVehicleIdRef.current = vehicleId;
    } else if (stateVehicle) {
      return;
    }
    const twoHireVehicle = allVehicles.find((v) => v.vehicleId === vehicleId);
    setFetchedVehicle(twoHireVehicle ? toDisplayVehicle(twoHireVehicle) : null);
  }, [stateVehicle, vehicleId, vehiclesLoading, allVehicles, vehiclesRefreshed]);

  useEffect(() => {
    if (!vehicle && !vehiclesLoading && vehiclesRefreshed) {
      navigate("/fleet-table", { replace: true });
    }
  }, [vehicle, vehiclesLoading, vehiclesRefreshed, navigate]);

  /**
   * Loads the departments this vehicle currently belongs to
   * (vehicle_departments, joined for the display name) and its own home
   * department (vehicle_profiles.department_id) — both read-only here,
   * unlike HandleVehiclePage's editable Afdeling(er)/Hjemmeafdeling. "Alle
   * køretøjer" always sorts first among vehicleDepartments (see
   * AuthContext.tsx's loadAvailableDepartments for the same convention).
   *
   * The home department's name is resolved via a second, separate query
   * (fetch department_id, then look its name up in departments) rather than
   * a single `vehicle_profiles.select("departments(name)")` embedded query
   * — that embed reliably came back null despite department_id genuinely
   * being set (confirmed via a direct diagnostic query), most likely
   * PostgREST's schema cache not having picked up this FK yet (it was added
   * via a later migration, see add_vehicle_profiles_costumer_and_department_fk.sql).
   * Splitting into two plain queries sidesteps that relationship-detection
   * entirely.
   */
  useEffect(() => {
    if (!vehicle || !isAdmin) return;

    let cancelled = false;
    setDepartmentsLoading(true);
    setDepartmentsError(null);

    void Promise.all([
      supabase
        .from("vehicle_departments")
        .select("department_id, departments(name)")
        .eq("vehicle_id", vehicle.vehicleId)
        .returns<VehicleDepartmentRow[]>(),
      supabase
        .from("vehicle_profiles")
        .select("department_id")
        .eq("vehicle_id", vehicle.vehicleId)
        .maybeSingle<VehicleProfileHomeRow>(),
    ]).then(async ([vehicleDepartmentsResult, homeResult]) => {
      if (cancelled) return;
      if (vehicleDepartmentsResult.error) {
        setDepartmentsError(vehicleDepartmentsResult.error.message);
        setDepartmentsLoading(false);
        return;
      }
      const departments = (vehicleDepartmentsResult.data ?? [])
        .filter((row): row is VehicleDepartmentRow & { departments: { name: string } } => row.departments !== null)
        .map((row) => ({ department_id: row.department_id, name: row.departments.name }))
        .sort((a, b) => a.name.localeCompare(b.name));
      setVehicleDepartments(departments);

      const homeDepartmentId = homeResult.data?.department_id ?? null;
      if (!homeDepartmentId) {
        setHomeDepartmentName(null);
        setDepartmentsLoading(false);
        return;
      }
      const { data: homeDepartment } = await supabase
        .from("departments")
        .select("name")
        .eq("department_id", homeDepartmentId)
        .maybeSingle<{ name: string }>();
      if (cancelled) return;
      setHomeDepartmentName(homeDepartment?.name ?? null);
      setDepartmentsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [vehicle, isAdmin]);

  /** Loads the genuine Nummerplade (see numberPlate's own doc comment above) — open to any authenticated user (not gated on isAdmin like the department fetch above), matching vehicle_profiles' own SELECT RLS. */
  useEffect(() => {
    if (!vehicle) return;

    let cancelled = false;
    setNumberPlateLoading(true);

    void supabase
      .from("vehicle_profiles")
      .select("number_plate, vehicle_ident, department_id, drivmiddel, parking, blocked_at, iot_id, twohire_profile")
      .eq("vehicle_id", vehicle.vehicleId)
      .maybeSingle<VehicleProfilePlateRow>()
      .then(({ data }) => {
        if (cancelled) return;
        setNumberPlate(data?.number_plate ?? null);
        setVehicleIdent(data?.vehicle_ident ?? null);
        setIdentDepartmentId(data?.department_id ?? null);
        setDrivmiddel(data?.drivmiddel ?? null);
        setParking(data?.parking ?? null);
        setBlockedAt(data?.blocked_at ?? null);
        setIotId(data?.iot_id ?? null);
        setTwohireProfile(data?.twohire_profile ?? null);
        setNumberPlateLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [vehicle]);

  /** Admin/sysadm-only "!" health button shown next to the "Køretøjsdetaljer" heading below — see lib/vehicleHealth.ts's own doc comment (shared with VehiclesPage.tsx's fleet table) for what counts as "unhealthy". Reads `liveVehicle` (falling back to the possibly-stale `vehicle` only if allVehicles hasn't loaded this vehicle yet) — see liveVehicle's own doc comment for why: this button exists specifically to catch stale signals, so feeding it a frozen router-state snapshot would silently defeat its whole purpose. Empty (button hidden) for a non-admin viewer, or before the vehicle is known. Computed above the early return below because useStaleSignalRefresh is a hook, same as VehiclesPage's own gating. */
  const healthIssues = isAdmin && vehicle ? getVehicleHealthIssues(liveVehicle ?? vehicle, position?.updatedAtIso ?? null) : [];
  /** Re-reads a too-old signal from 2hire before settling on the warning — see useStaleSignalRefresh. */
  useStaleSignalRefresh(vehicle ? [{ vehicleId: vehicle.vehicleId, issues: healthIssues }] : []);
  /** The current time, for the "kl. HH:MM" data ages (refreshed every 30 s). */
  const nowIso = useNow();
  /** Wide screen; together with isAdmin it puts the map and the panel side by side (same as BookingDetailsPage). */
  const wideLayout = useWideLayoutActive();
  const adminDesktop = isAdmin && wideLayout;

  if (!vehicle) {
    return vehiclesLoading ? (
      <PageLoading label="Indlæser køretøj…" />
    ) : null;
  }

  /**
   * "Slet køretøj" doesn't delete anything directly — a customer admin can't,
   * since the physical 2hire board installed in the vehicle has to be
   * removed and the vehicle deregistered from 2hire, both FLEETii's job (see
   * send-vehicle-deletion-request.mts). This just records the request and
   * emails FLEETii; the real deletion happens later, from
   * VehicleDeletePage.tsx, once staff confirm the device is out. Stays on
   * this page on success (the vehicle still exists) and shows a persistent
   * confirmation instead — mirrors NewVehiclePage.tsx's "Bestillingen er
   * sendt." pattern.
   */
  const handleDeleteVehicle = async () => {
    setIsDeleting(true);
    setDeleteError(null);

    try {
      const response = await callFunction("send-vehicle-deletion-request", { body: { vehicleId: vehicle.vehicleId } });

      const result = response.data as { ok?: boolean; error?: string };

      if (!response.ok) {
        setDeleteError(result.error ?? "Kunne ikke sende anmodningen.");
        setIsDeleting(false);
        return;
      }
    } catch {
      setDeleteError("Kunne ikke kontakte serveren. Prøv igen senere.");
      setIsDeleting(false);
      return;
    }

    setIsDeleting(false);
    setShowDeleteConfirm(false);
    setDeleteRequestSent(true);
  };

  /**
   * "Bloker køretøj": immobilizes the vehicle via 2hire's real "stop"
   * generic command (2hire has no distinct "immobilize" command — "stop" IS
   * the immobilize command, confirmed against 2hire's own API reference;
   * same command the regular "Lås" button sends) via the existing
   * useVehicleLockState.setLock, then additionally persists
   * vehicle_profiles.blocked_at so the vehicle is marked "Blokeret"
   * everywhere (VehiclesPage/AllBookingsPage/BookingDetailsPage/
   * FleetManagementPage), the same way costumers.deactivated_at marks a
   * blocked costumer — distinct from vehicle_signals.locked, which only
   * tracks the last Lås/Lås op press. Admin-only (see the button below);
   * setLock's own lockEnabled/unlockEnabled gate is already forced true for
   * isAdmin regardless of booking state, so this always succeeds
   * independent of whether the vehicle is currently reserved.
   */
  const handleBlockVehicle = async () => {
    setIsBlocking(true);
    setBlockError(null);

    const lockSuccess = await setLock(true);
    if (!lockSuccess) {
      setBlockError("Kunne ikke låse køretøjet via IoT device. Prøv igen.");
      setIsBlocking(false);
      return;
    }

    const blockedTimestamp = new Date().toISOString();
    const { error } = await supabase
      .from("vehicle_profiles")
      .update({ blocked_at: blockedTimestamp })
      .eq("vehicle_id", vehicle.vehicleId);

    if (error) {
      setBlockError("Køretøjet blev låst, men kunne ikke markeres som blokeret. Prøv igen.");
      setIsBlocking(false);
      return;
    }

    setBlockedAt(blockedTimestamp);
    setIsBlocking(false);
    setShowBlockConfirm(false);
  };

  /**
   * "Frigiv køretøj" (shown instead of "Bloker køretøj" once blockedAt is
   * set): sends 2hire's real "start" generic command — releasing the
   * 2hire-side immobilization "stop" put in place by handleBlockVehicle —
   * via setLock's new `command` override, but still persists
   * vehicle_signals.locked: true (NOT false/unlocked), since releasing an
   * administrative block should leave the vehicle in its normal resting
   * state (locked, waiting for the next renter's own booking to unlock it),
   * not in an actually-unlocked state with nobody renting it. Then clears
   * vehicle_profiles.blocked_at. Reuses the same isBlocking/blockError/
   * showBlockConfirm state as handleBlockVehicle — the two are mutually
   * exclusive (only one of "Bloker"/"Frigiv" is ever rendered at a time).
   */
  const handleUnblockVehicle = async () => {
    setIsBlocking(true);
    setBlockError(null);

    const releaseSuccess = await setLock(true, "start");
    if (!releaseSuccess) {
      setBlockError("Kunne ikke frigive køretøjet. Prøv igen.");
      setIsBlocking(false);
      return;
    }

    const { error } = await supabase
      .from("vehicle_profiles")
      .update({ blocked_at: null })
      .eq("vehicle_id", vehicle.vehicleId);

    if (error) {
      setBlockError("Køretøjet blev frigivet, men blokeringen kunne ikke fjernes. Prøv igen.");
      setIsBlocking(false);
      return;
    }

    setBlockedAt(null);
    setIsBlocking(false);
    setShowBlockConfirm(false);
  };

  /** Sends Lås (true) or Lås op (false) and shows the confirmation pop-up on success; a failure shows lockError in the footer. */
  const sendLock = async (nextLocked: boolean) => {
    setLockBusy(nextLocked ? "lock" : "unlock");
    const success = await setLock(nextLocked);
    setLockBusy(null);
    if (success) {
      triggerLockConfirmation(nextLocked ? "locked" : "unlocked");
      // Re-read the vehicle data, so the Startspærre icon in the header shows the new state.
      void refreshVehicles(vehicleId);
    }
  };

  /** The freshest vehicle data (see liveVehicle), for the tiles and the offline state. */
  const fresh = liveVehicle;
  /** Offline = the vehicle's last online signal says it isn't. Unknown, so not offline, until the vehicle data has loaded. */
  const offline = fresh?.online === "FALSE";
  /** Data ages ("kl. HH:MM") go on every value for admins, and for everyone while the vehicle is offline (UI rules). */
  const showTimes = isAdmin || offline;
  /** A signal time as "kl. HH:MM" ("7. sep. kl. HH:MM" when it isn't today), or null when unknown or not shown. */
  const clock = (iso: string | null | undefined) => (showTimes && iso ? formatDanishClock(iso, nowIso) : null);

  /** Title line 1: Køretøj-ID / Nummerplade when the department uses Køretøj-ID, else the plate. */
  const plate = numberPlateLoading ? "Indlæser…" : formatVehicleIdentLabel(vehicleIdent, numberPlate, useVehicleIdent);
  /** Title line 2: "{make model} · {årgang}". The mileage has its own Kilometer tile (user request 2026-12-23). */
  const subtitle = [vehicle.vehicle, vehicle.version].filter(Boolean).join(" · ");
  /** Kilometer tile (all roles since 2026-12-23): the odometer, "12.345 km". */
  const distanceCovered = fresh?.distanceCovered ?? vehicle.distanceCovered;
  const kmValue = distanceCovered ? formatKilometerstand(distanceCovered) : "—";
  const kmTime = clock(fresh?.distanceCoveredUpdatedAtIso ?? vehicle.distanceCoveredUpdatedAtIso);
  /** Drivmiddel tile: "El · 82 %". */
  const autonomyPercentage = fresh?.autonomyPercentage ?? vehicle.autonomyPercentage;
  const fuelValue = numberPlateLoading ? "…" : [drivmiddel, autonomyPercentage?.replace(/%$/, " %")].filter(Boolean).join(" · ") || "—";
  const fuelTime = clock(fresh?.autonomyPercentageUpdatedAtIso ?? vehicle.autonomyPercentageUpdatedAtIso);
  /** Rækkevidde tile: remaining range, "174 km". */
  const rangeTime = clock(fresh?.autonomyRangeUpdatedAtIso);
  /** Batteri tile: the 12 V starter battery's voltage, "12,5 V". */
  const batteryTime = clock(fresh?.externalVoltageUpdatedAtIso);

  /** Lås/Lås op: greyed out while the vehicle is offline, or when the rules don't allow either command now (a non-admin outside their booking). */
  const lockButtonsDisabled = lockStateLoading || offline || (!lockEnabled && !unlockEnabled);
  const lockConfirmationMessage =
    lockConfirmationKey === "unlocked" ? "Køretøjet er nu låst op. God tur" : lockConfirmationKey === "locked" ? "Køretøjet er nu låst" : null;

  /** The map (admins only): the vehicle's position, the address pill, and the small "Live" map button under the recenter button (LeafletMap's liveToggle; a big pill switch top-right was too dominant, user 2026-12-23). addressBottom lifts the pill clear of the phone panel's overlap. */
  const renderMapArea = (addressBottom: string) => (
    <>
      {/* Offline: the map is greyed out (as on BookingDetailsPage). */}
      <div className={`absolute inset-0 ${offline ? "opacity-70 grayscale-[60%]" : ""}`}>
        <LeafletMap
          lat={savedMapView?.lat ?? stableCenter.lat}
          lng={savedMapView?.lng ?? stableCenter.lng}
          zoom={savedMapView?.zoom ?? (position ? 17 : 7)}
          markerLat={position?.lat ?? DENMARK_CENTER.lat}
          markerLng={position?.lng ?? DENMARK_CENTER.lng}
          onViewChange={handleMapViewChange}
          showMarker={Boolean(position)}
          markerPopupTitle={vehicle.plate}
          className="absolute inset-0"
          followMarker
          liveToggle={{ active: liveEnabled, onToggle: () => setLiveEnabled((prev) => !prev) }}
        />
      </div>
      {!position && <MapOverlayMessage>Der er ingen GPS position tilgængelig for dette køretøj</MapOverlayMessage>}
      {/* Address line at the bottom of the map; empty while Live is on. */}
      {position && !liveEnabled && (
        <div className={`pointer-events-none absolute inset-x-0 ${addressBottom} z-[1000] flex justify-center px-4`}>
          <span className="max-w-full truncate rounded-full bg-white/95 px-3 py-1 text-xs text-brand-600 shadow-sm">
            {addressLoading ? "Henter adresse…" : (address ?? "Ingen adresse fundet")}
          </span>
        </div>
      )}
    </>
  );

  /** Panel content: title rows, value tiles, then (admins) the Detaljer card. */
  const content = (
    <>
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-2xl font-bold tracking-[0.02em] text-brand-900">{plate}</h2>
            {/* Same "Blokeret" badge as everywhere this vehicle is shown (vehicle_profiles.blocked_at). */}
            {blockedAt && <BlockedBadge />}
          </div>
          {/* Status icon band right-aligned in the vehicle's title row, the same as each row of the fleet table and as on Reservationsdetaljer: driving car, low battery, Startspærre, health "!"/offline — see VehicleStatusIcons. Admin/sysadm only. Moved here from the top header's title bar (user request 2026-12-27). */}
          {isAdmin && <VehicleStatusIcons vehicle={liveVehicle ?? vehicle} healthIssues={healthIssues} />}
        </div>
        <p className="min-w-0 truncate text-sm text-brand-500">
          {subtitle || "—"}
        </p>
      </div>

      {/* Tiles in a 2×2 grid (user request 2026-12-23): Kilometer · Rækkevidde, then Drivmiddel · Batteri. */}
      <div className="grid grid-cols-2 gap-2">
        <VehicleValueTile label="Kilometer" updated={kmTime} value={kmValue} icon={<GaugeIcon />} />
        <VehicleValueTile label="Rækkevidde" updated={rangeTime} value={fresh?.autonomyRange || "—"} icon={<RouteIcon />} />
        <VehicleValueTile label="Drivmiddel" updated={fuelTime} value={fuelValue} icon={<FuelIcon />} />
        <VehicleValueTile label="Batteri" updated={batteryTime} value={fresh?.externalVoltage || "—"} icon={<BatteryIcon />} />
      </div>

      {isAdmin && (
        <TileCard title="Detaljer" icon={<CarIcon />}>
          <div className="flex flex-col gap-2">
            {/* Afdeling(er) only when the vehicle belongs to more than one department (or the fetch failed); one department is already Hjemmeafdeling. */}
            {!departmentsLoading && (departmentsError || vehicleDepartments.length > 1) && (
              <DetailRow label="Afdeling(er)">
                {departmentsError ? (
                  <span className="text-red-700">{departmentsError}</span>
                ) : (
                  vehicleDepartments.map((department) => (
                    <span key={department.department_id} className="block">
                      {department.name}
                    </span>
                  ))
                )}
              </DetailRow>
            )}
            <DetailRow label="Hjemmeafdeling">{departmentsLoading ? "Indlæser…" : (homeDepartmentName ?? "—")}</DetailRow>
            <DetailRow label="P-plads">{numberPlateLoading ? "Indlæser…" : (parking ?? "—")}</DetailRow>
            {/* sysadm only: the 2hire board's internals. "2hire-device" sums up QR-kode + 2hire-profil, and the two raw values are always shown below it (the eye-button fold was removed 2026-12-27, user request). */}
            {isSysadm && (
              <>
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-brand-500">2hire-device</span>
                  {numberPlateLoading ? (
                    <span className="text-brand-500">Indlæser…</span>
                  ) : (
                    <span className={`font-medium ${iotId && twohireProfile ? "text-brand-900" : "text-red-700"}`}>
                      {iotId && twohireProfile ? "Konfigureret" : "Ikke konfigureret"}
                    </span>
                  )}
                </div>
                <DetailRow label="QR-kode">{iotId ?? "—"}</DetailRow>
                <DetailRow label="2hire-profil">{twohireProfile ?? "—"}</DetailRow>
              </>
            )}
          </div>
        </TileCard>
      )}
    </>
  );

  /** Footer rows: Rediger · Bloker/Frigiv · Slet (admins), offline hint, errors, then Lås / Lås op. */
  const footerRows = (
    <>
      {isAdmin && (
        <div className="grid grid-cols-3 gap-[10px]">
          <Button variant="secondary" pill type="button" onClick={() => navigate("/edit-vehicle", { state: { vehicle } })}>
            Rediger
          </Button>
          {/* "Frigiv" once blocked; both open the same ConfirmDialog, branched by blockedAt below. */}
          <Button variant="danger" pill type="button" onClick={() => setShowBlockConfirm(true)}>
            {blockedAt ? "Frigiv" : "Bloker"}
          </Button>
          {deleteRequestSent ? (
            <span className="flex items-center justify-center rounded-full bg-accent-50 px-2 py-1 text-center text-xs font-semibold text-accent-700">
              Sletning anmodet
            </span>
          ) : (
            <Button variant="danger" pill type="button" onClick={() => setShowDeleteConfirm(true)}>
              Slet
            </Button>
          )}
        </div>
      )}
      {offline && <p className="text-center text-[13px] text-brand-500">Lås og lås op virker ikke lige nu, da bilen er offline</p>}
      {lockError && <p className="text-center text-[13px] text-red-700">{lockError}</p>}
      <VehicleLockButtons
        onLock={() => void sendLock(true)}
        onUnlock={() => void sendLock(false)}
        disabled={lockButtonsDisabled}
        busy={lockBusy}
        confirmationMessage={lockConfirmationMessage}
      />
    </>
  );

  return (
    <>
      <PageShell>
        <PageHeader title="Køretøjsdetaljer" />

        {/* Same look as BookingDetailsPage (user request 2026-12-23). Admin wide format: map and panel side by side. Admin phone: a 200 px map with the white panel overlapping it. Non-admin: no map, the panel alone. */}
        {adminDesktop ? (
          <div className="flex min-h-0 flex-1 flex-wrap items-stretch gap-5 overflow-y-auto pt-5">
            <div className="relative isolate z-0 min-h-[640px] flex-[999_1_560px] overflow-hidden rounded-2xl">{renderMapArea("bottom-3")}</div>
            <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-[10px] rounded-2xl border border-brand-100 bg-white p-5">
              {content}
              <div className="mt-auto flex flex-col gap-2 pt-3">{footerRows}</div>
            </div>
          </div>
        ) : isAdmin ? (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* isolate + z-0 keep Leaflet's own high z-index panes underneath the overlapping panel. */}
            <div className="relative isolate z-0 h-[200px] shrink-0 overflow-hidden">{renderMapArea("bottom-[30px]")}</div>
            <div className="relative z-10 -mt-6 flex min-h-0 flex-1 flex-col rounded-[24px] bg-white shadow-[0_-6px_16px_rgba(12,29,47,0.08)]">
              <ScrollArea className="flex flex-col gap-[10px] px-5 pt-4 pb-4">{content}</ScrollArea>
              <div className="flex shrink-0 flex-col gap-2 border-t border-[#eef1f4] px-5 pt-2 pb-4">{footerRows}</div>
            </div>
          </div>
        ) : (
          <SheetPanel footer={<div className="flex flex-col gap-2">{footerRows}</div>}>{content}</SheetPanel>
        )}
      </PageShell>

      {showDeleteConfirm && (
        <ConfirmDialog
          message="Er du sikker på, at du vil anmode om sletning af dette køretøj? FLEETii kontakter dig for at aftale afmontering af evt. installeret device."
          error={deleteError}
          onCancel={() => setShowDeleteConfirm(false)}
          onConfirm={() => void handleDeleteVehicle()}
          isPending={isDeleting}
          confirmPendingLabel="Sender…"
        />
      )}

      {showBlockConfirm && (
        <ConfirmDialog
          message={
            blockedAt
              ? "Er du sikker på, at du vil frigive dette køretøj? Køretøjet frigives med det samme i låst tilstand."
              : "Er du sikker på, at du vil blokere dette køretøj? Køretøjet låses med det samme og kan ikke startes igen før det frigives."
          }
          error={blockError}
          onCancel={() => setShowBlockConfirm(false)}
          onConfirm={() => void (blockedAt ? handleUnblockVehicle() : handleBlockVehicle())}
          isPending={isBlocking}
          confirmPendingLabel={blockedAt ? "Frigiver…" : "Blokerer…"}
        />
      )}
    </>
  );
}
