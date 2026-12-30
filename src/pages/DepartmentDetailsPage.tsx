import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { isSysadm as isSysadmRole } from "../lib/roles";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { SheetPanel } from "../components/SheetPanel";
import { TileCard, StackedField } from "../components/TileCard";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Modal } from "../components/Modal";
import { CountBadge } from "../components/CountBadge";
import { BriefcaseIcon, GearIcon } from "../components/LineIcons";
import { ListCard, ListCardAddButton, ListCardMessage, ListCardRow } from "../components/ListCard";
import { STACKED_INPUT_CLASS } from "../lib/formStyles";
import { LeafletMap } from "../components/LeafletMap";
import { DepartmentSettingsPanel } from "./SettingsAdminPage";
import { MapOverlayMessage } from "../components/MapOverlayMessage";
import { use2hireGPS, use2hireVehicle } from "../contexts/VehicleContext";
import { useVehicleIdentLookup } from "../hooks/useVehicleIdentLookup";
import { formatVehicleIdentLabel, toDisplayVehicle } from "../lib/bookings";
import { BlockedBadge } from "../components/BlockedBadge";
import { VehicleStatusIcons } from "../components/VehicleStatusIcons";
import { getVehicleHealthIssues } from "../lib/vehicleHealth";
import { useStaleSignalRefresh } from "../hooks/useStaleSignalRefresh";
import { useOpenInScope } from "../hooks/useOpenInScope";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useCostumerQuickJumpOptions } from "../hooks/useCostumerQuickJumpOptions";
import { useOwnDepartmentIds } from "../hooks/useEffectiveAfdelingId";
import { supabase } from "../lib/supabase";
import { pageTitle } from "../lib/pageTitle";
import { nowUtcIso } from "../lib/time";
import { ScrollArea } from "../components/ScrollArea";

/** A row from the `departments` table, scoped to this costumer. */
type Department = { department_id: string; name: string | null; address: string | null };

/** One row of the department card's "Brugere" list (user_profiles). */
type DepartmentUser = {
  user_id: string;
  full_name: string | null;
  email: string | null;
  user_ident: string | null;
  role: string;
  deleted_at: string | null;
};

/** Map center when the department has no vehicle with a GPS position: all of Denmark (same as /fleet-map). */
const DENMARK_CENTER = { lat: 56.2639, lng: 9.5018 };

/** sessionStorage key prefix for the last-selected department, one entry per costumer (see the selection-persistence effect below). */
const SELECTED_DEPARTMENT_KEY_PREFIX = "department-details:selected:";

/**
 * "Afdelinger hos {costumer}" page ("/department-details") — reachable by
 * any admin (see ProtectedRoute requireAdmin in App.tsx: "admin" and
 * "sysadm" both reach this page now), from CostumerDetailsPage's
 * "Administration af afdelinger" button, AdminFrontpage's own AFDELINGER
 * button, or CostumerAdministrationPage's own department quick-jump. This
 * page has no direct-URL fallback, since there's no meaningful way to reach
 * it without a Kunde in scope — its own costumerId/costumerName are a
 * direct alias of the page's own Kunde/Afdeling (useAuth(), set by the
 * caller in this page's history entry — see lib/pageScope.ts);
 * missing costumerId (a sysadm's fully-unscoped "Alle") redirects back to
 * "/costumers". Every caller that needs a SPECIFIC department pre-selected
 * here (rather than falling back to sessionStorage/auto-selecting the first
 * one — see selectedDepartmentId's own doc comment) opens this page with
 * that department (useOpenInScope), the same mechanism this page's own
 * KØRETØJER/BRUGERE/Flådestyring buttons below use. It fetches its own department list here
 * rather than needing it pre-fetched and passed along, unlike the old
 * EditDepartmentsPage.tsx this absorbed (see below).
 *
 * 2026-08-28: this page absorbed EditDepartmentsPage.tsx's own table (view/
 * rename/address-edit) wholesale, at the user's request — the previous
 * AFDELINGER → this page (create/select/delete) → "Rediger afdelinger" →
 * EditDepartmentsPage (rename/address-edit) → KØRETØJER/BRUGERE flow was
 * "too complicated". EditDepartmentsPage.tsx no longer exists.
 *
 * 2026-09-14: the row-level rename/address-edit capability that migration
 * brought along was removed again — it now duplicates
 * SettingsAdminPage.tsx's own "Afdelingsoplysninger" section
 * (/department-settings), which both roles can reach from here via the
 * "Indstillinger" button below (previously admin-only; opened to sysadm too
 * the same day, see App.tsx's route). Each row here is now plain
 * view/select only: clicking one (anywhere on the row, not just a name)
 * sets selectedDepartmentId (page-local UI state) — besides gating "Slet
 * afdeling" below, this also drives the KØRETØJER/BRUGERE/Flådestyring/
 * Indstillinger buttons below: each opens its page already working in
 * selectedDepartmentId (see useOpenInScope), since VehiclesPage/
 * DepartmentPage/FleetManagementPage/SettingsAdminPage read Kunde/Afdeling
 * from the page's own scope (lib/pageScope.ts). Auto-selects the first loaded
 * department (and re-selects the first REMAINING one after a delete) rather
 * than leaving nothing selected, so the quick-nav always has a real target
 * once there's at least one department to point at. Create/delete stays
 * sysadm-only below (gated on profile.role, not the route itself, since a
 * regular admin still needs the same route to browse/select their own
 * costumer's departments).
 *
 * The title-bar filter popup also gets "Køretøjer"/"Brugere" quick-jump
 * fields (koretoejNavigate/brugerNavigate below) — same
 * AdminFrontpage.tsx/useCostumerQuickJumpOptions pattern, for either role,
 * since this page shows department rows to click, not vehicle/user rows.
 * Unlike AdminFrontpage.tsx's own whole-costumer version, both the option
 * list AND the ident flags are narrowed to whichever department is
 * currently selectedDepartmentId (useCostumerQuickJumpOptions' own optional
 * departmentId param, added 2026-09-14 — this page has a real per-row
 * selection to key off, so there's no need for that page's
 * whole-costumer approximation) — so the quick-jump only ever offers
 * vehicles/users that actually belong to the row currently selected above,
 * not the whole costumer regardless of it.
 *
 * 2026-12-23 redesign (Reservationsdetaljer look): SheetPanel with an
 * Afdelinger ListCard ("+" = Opret afdeling modal, sysadm) and a TileCard for
 * the selected department (Køretøjer · Brugere · Reservationer · Indstillinger); the
 * sysadm's "Slet afdeling" sits in the sheet's footer behind a ConfirmDialog.
 */
export function DepartmentDetailsPage() {
  const navigate = useNavigate();
  const {
    profile,
    costumerId: activeCostumerId,
    costumerName: activeCostumerName,
    afdelingId: activeAfdelingId,
    scopeNavigationState,
  } = useAuth();
  const isSysadm = isSysadmRole(profile?.role);
  /** This page's own identity IS the page's current Kunde — there's no separate router-state seed any more (see CostumerAdministrationPage.tsx's afdelingNavigate quick-jump and CostumerDetailsPage.tsx's own drill-down buttons, which both open this page already scoped — lib/pageScope.ts). */
  const costumerId = activeCostumerId;
  const costumerName = activeCostumerName;

  /** Every department of the costumer, as loaded — see `departments` below for what the page actually shows. */
  const [costumerDepartments, setDepartments] = useState<Department[]>([]);
  const [departmentsFetching, setDepartmentsLoading] = useState(true);
  /** A non-sysadm's own departments (home + grants); null for a sysadm. */
  const ownDepartmentIds = useOwnDepartmentIds();
  /**
   * The departments this page lists: all of the costumer's for a sysadm,
   * only the user's own (Hjemmeafdeling + grants, as RLS's
   * can_access_department) for everyone else. Code review M15: an admin used
   * to be able to open a non-granted department here, where Indstillinger
   * showed defaults and Opdater failed with a raw RLS error.
   */
  const departments = useMemo(
    () => (ownDepartmentIds ? costumerDepartments.filter((d) => ownDepartmentIds.has(d.department_id)) : costumerDepartments),
    [costumerDepartments, ownDepartmentIds],
  );
  /** Still loading while a non-sysadm's own departments haven't arrived yet (they always have at least their Hjemmeafdeling), so the list never flashes "Ingen afdelinger fundet." */
  const departmentsLoading = departmentsFetching || (ownDepartmentIds !== null && ownDepartmentIds.size === 0);
  const [departmentsError, setDepartmentsError] = useState<string | null>(null);
  // Which row is highlighted — set on any row click.
  // activeAfdelingId (the department this page was opened with — e.g. a
  // sysadm arriving via CostumerAdministrationPage's department quick-jump)
  // wins first;
  // otherwise seeded from sessionStorage (see the persistence effect below)
  // rather than always starting null: this page fully remounts on
  // browser-back from KØRETØJER/BRUGERE (a different route), which would
  // otherwise reset the selection to null and let the auto-select-first
  // effect below pick whichever department sorts first, silently discarding
  // whatever the admin had actually selected before navigating away. Either
  // way, the auto-select-first effect below still validates it against the
  // loaded list once that arrives (e.g. a stale/foreign department_id), same
  // as for the sessionStorage path.
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string | null>(() => {
    if (activeAfdelingId) return activeAfdelingId;
    if (!costumerId) return null;
    try {
      return sessionStorage.getItem(SELECTED_DEPARTMENT_KEY_PREFIX + costumerId);
    } catch {
      return null;
    }
  });
  const [isAddingDepartment, setIsAddingDepartment] = useState(false);
  const [newDepartmentName, setNewDepartmentName] = useState("");
  /** Adresse typed in the Opret afdeling modal (optional). */
  const [newDepartmentAddress, setNewDepartmentAddress] = useState("");
  const [departmentError, setDepartmentError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<"delete-department" | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** Row counts for the KØRETØJER/BRUGERE/RESERVATIONER quick-nav below — see CostumerDetailsPage.tsx's own version of the same badge. Scoped to the selected department (matching those buttons' own department_id-filtered navigation below), not the whole costumer — re-fetched whenever selectedDepartmentId changes. */
  const [vehiclesCount, setVehiclesCount] = useState<number | null>(null);
  const [usersCount, setUsersCount] = useState<number | null>(null);
  const [bookingsCount, setBookingsCount] = useState<number | null>(null);
  /** Whether afdelingId's (selectedDepartmentId's) department_settings shows Køretøj-ID/Bruger-ID — used only for the title-bar filter's own Køretøjer/Brugere quick-jump labels below, exactly like AdminFrontpage.tsx's own copy of this pattern, but keyed off a real per-row selection here rather than that page's whole-costumer approximation. */
  const { useUserIdent, useVehicleIdent } = useIdentSettings(selectedDepartmentId);
  /** True once the title-bar filter popup has been opened at least once — see useCostumerQuickJumpOptions' own `enabled` doc comment, and AdminFrontpage.tsx's identical copy of this gate. */
  const [quickJumpEnabled, setQuickJumpEnabled] = useState(false);
  const { vehicleOptions, userOptions } = useCostumerQuickJumpOptions(
    costumerId,
    quickJumpEnabled,
    { useVehicleIdent, useUserIdent },
    selectedDepartmentId,
  );

  const canSubmitDepartment = newDepartmentName.trim().length > 0;

  /**
   * The map at the top of the page (user request 2026-12-23, replacing the
   * department card's "Kort" button): the selected department's vehicles
   * that have a GPS position, from the same live VehicleContext data as
   * /fleet-map. Sorted by vehicleId so the "primary" marker stays stable.
   */
  const gpsPositions = use2hireGPS();
  const twoHireVehicles = use2hireVehicle();
  const departmentVehicleIds = new Set(
    twoHireVehicles.filter((v) => selectedDepartmentId && v.departmentIds.includes(selectedDepartmentId)).map((v) => v.vehicleId),
  );
  const mapPositions = gpsPositions.filter((g) => departmentVehicleIds.has(g.vehicleId)).sort((a, b) => a.vehicleId.localeCompare(b.vehicleId));
  const activeVehicleIds = new Set(twoHireVehicles.filter((v) => v.tripDetected === "TRUE").map((v) => v.vehicleId));
  /**
   * What the top area shows: the map, or — after a tap on "Køretøjer",
   * "Brugere" or "Indstillinger" — the department's vehicle list, user list
   * or settings (DepartmentSettingsPanel, as on /department-settings) in its
   * place. Leaving Indstillinger without Opdater drops unsaved changes (user
   * request 2026-12-23). A second tap on the same button brings the map
   * back. Not remembered between visits.
   */
  const [topView, setTopView] = useState<"map" | "vehicles" | "users" | "settings">("map");
  /** The element (between the settings and the department card) that DepartmentSettingsPanel portals its Fortryd · Opdater pair into while "Indstillinger" is open. */
  const [settingsFooterElement, setSettingsFooterElement] = useState<HTMLDivElement | null>(null);
  const showVehicleList = topView === "vehicles";
  /** The department's users for the "Brugere" list (home department = this one, sysadm excluded, as on /department). Fetched when the list is opened, and again on a department change while it is open. */
  const [departmentUsers, setDepartmentUsers] = useState<DepartmentUser[] | null>(null);
  const [departmentUsersError, setDepartmentUsersError] = useState<string | null>(null);
  useEffect(() => {
    if (topView !== "users" || !selectedDepartmentId) return;
    let cancelled = false;
    setDepartmentUsers(null);
    setDepartmentUsersError(null);
    void supabase
      .from("user_profiles")
      .select("user_id, full_name, email, user_ident, role, deleted_at")
      .eq("department_id", selectedDepartmentId)
      .neq("role", "sysadm")
      .order("full_name", { ascending: true })
      .returns<DepartmentUser[]>()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) setDepartmentUsersError(error.message);
        else setDepartmentUsers(data ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [topView, selectedDepartmentId]);
  /** The selected department's vehicles for the list, in the /fleet-table phone layout (Køretøj, model, Blokeret + status icons), sorted by Køretøj. */
  const departmentVehicles = twoHireVehicles
    .filter((v) => departmentVehicleIds.has(v.vehicleId))
    .map(toDisplayVehicle)
    .sort((a, b) => a.plate.localeCompare(b.plate, "da"));
  /** Each listed vehicle's "!" health issues (lib/vehicleHealth.ts), as on /fleet-table. Only while the list shows, so the stale-signal refresh doesn't run for a hidden list. */
  const healthEntries = showVehicleList
    ? departmentVehicles.map((vehicle) => ({
        vehicleId: vehicle.vehicleId,
        issues: getVehicleHealthIssues(vehicle, gpsPositions.find((g) => g.vehicleId === vehicle.vehicleId)?.updatedAtIso ?? null),
      }))
    : [];
  useStaleSignalRefresh(healthEntries);
  /** Køretøj-ID/nummerplade and blocked state for every vehicle in the department (map labels and the list's Blokeret badge). */
  const identByVehicleId = useVehicleIdentLookup(Array.from(departmentVehicleIds));
  /** A marker's always-visible label: Køretøj-ID / nummerplade as the department shows it, plus " (Blokeret)". */
  const vehicleLabel = (vehicleId: string): string =>
    formatVehicleIdentLabel(identByVehicleId[vehicleId]?.vehicleIdent, identByVehicleId[vehicleId]?.numberPlate, useVehicleIdent) +
    (identByVehicleId[vehicleId]?.blocked ? " (Blokeret)" : "");
  const [primaryPosition, ...otherPositions] = mapPositions;

  /** Opens a vehicle/user page working in selectedDepartmentId (which can differ from the page's own department while just browsing rows here) — the scope travels in the new page's history entry (hooks/useOpenInScope.ts). */
  const openInScope = useOpenInScope();

  const loadDepartments = async (forCostumerId: string) => {
    setDepartmentsLoading(true);
    setDepartmentsError(null);

    const { data, error } = await supabase
      .from("departments")
      .select("department_id, name, address")
      .eq("costumer_id", forCostumerId)
      .order("name", { ascending: true })
      .returns<Department[]>();

    if (error) {
      setDepartmentsError(error.message);
      setDepartmentsLoading(false);
      return;
    }

    setDepartments(data ?? []);
    setDepartmentsLoading(false);
  };

  // Redirects back if reached without a costumer to scope to (e.g. a direct
  // URL/refresh — there's no fetch-by-id fallback here, since unlike
  // CostumerDetailsPage there's no :costumerId route param to fall back on).
  useEffect(() => {
    if (!costumerId) {
      navigate("/costumers", { replace: true });
      return;
    }
    void loadDepartments(costumerId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [costumerId]);

  /**
   * Follows the page's own Afdeling scope (lib/pageScope.ts) while this
   * page stays mounted — costumerId/costumerName above are a direct alias of
   * the page's own values, so there's no separate "Kunde changed" case left
   * to handle here; only a same-costumer Afdeling change needs reflecting
   * into the row selection. Reacts to CHANGE
   * only (the prevRef below), not to activeAfdelingId simply differing from
   * this page's own selection on mount — this page is routinely reached
   * with a specific department already chosen (see
   * selectedDepartmentId's own doc comment), and that normal arrival must
   * not immediately re-trigger this effect.
   */
  const prevActiveAfdelingIdRef = useRef(activeAfdelingId);
  useEffect(() => {
    const afdelingChanged = activeAfdelingId !== prevActiveAfdelingIdRef.current;
    prevActiveAfdelingIdRef.current = activeAfdelingId;
    if (!afdelingChanged || !activeAfdelingId) return;
    setSelectedDepartmentId(activeAfdelingId);
  }, [activeAfdelingId]);

  // Keeps a real department selected whenever one exists — auto-selects the
  // first loaded department if nothing's selected yet (or the sessionStorage-
  // seeded selection above turns out stale, e.g. that department was since
  // deleted, or belongs to a costumer's department list from before a
  // reload), and (since handleDeleteDepartment below clears
  // selectedDepartmentId back to null) re-selects the first REMAINING one
  // right after a delete too, rather than leaving the KØRETØJER/BRUGERE
  // quick-nav pointing at nothing. Never overrides a genuine, still-valid
  // selection.
  useEffect(() => {
    if (departments.length === 0) return;
    if (selectedDepartmentId && departments.some((d) => d.department_id === selectedDepartmentId)) return;
    setSelectedDepartmentId(departments[0].department_id);
  }, [departments, selectedDepartmentId]);

  // Persists the current selection per-costumer so it survives this page
  // fully remounting on browser-back from KØRETØJER/BRUGERE (see the
  // selectedDepartmentId initializer above for why that remount would
  // otherwise silently reset the selection). sessionStorage rather than
  // localStorage: this is just "what was I last looking at this session",
  // not something that should persist forever across browser restarts.
  useEffect(() => {
    if (!costumerId) return;
    try {
      if (selectedDepartmentId) {
        sessionStorage.setItem(SELECTED_DEPARTMENT_KEY_PREFIX + costumerId, selectedDepartmentId);
      } else {
        sessionStorage.removeItem(SELECTED_DEPARTMENT_KEY_PREFIX + costumerId);
      }
    } catch {
      /* ignore storage errors, e.g. private browsing with storage disabled */
    }
  }, [costumerId, selectedDepartmentId]);

  // Row counts for the KØRETØJER/BRUGERE/RESERVATIONER quick-nav below.
  useEffect(() => {
    if (!costumerId) return;

    let cancelled = false;
    // Vehicles: counted via vehicle_departments (the actual source of truth
    // for which department(s) a vehicle is visible/bookable from — see
    // vehicle_departments_table.sql — and what VehiclesPage's own Afdeling
    // filter matches against) rather than vehicle_profiles.department_id
    // (just that vehicle's "home" department, and not reliably populated
    // for newer vehicles — see add_vehicle_profiles_costumer_and_department_fk.sql).
    const vehiclesQuery = selectedDepartmentId
      ? supabase
          .from("vehicle_departments")
          .select("vehicle_id", { count: "exact", head: true })
          .eq("department_id", selectedDepartmentId)
      : supabase
          .from("vehicle_profiles")
          .select("vehicle_id", { count: "exact", head: true })
          .eq("costumer_id", costumerId);
    // Users: user_profiles.department_id IS each user's home department and
    // is what DepartmentPage's own Afdeling filter matches against directly
    // (no bridge table involved there), so this one stays as-is. Excludes
    // sysadm — that role's own costumer_id/department_id is just a Data
    // Filter scope pointer, not real membership, same exclusion
    // DepartmentPage.tsx's own Brugere query uses (2026-09-14 fix: this
    // badge could otherwise read one higher than the page it links to).
    let usersQuery = supabase
      .from("user_profiles")
      .select("user_id", { count: "exact", head: true })
      .eq("costumer_id", costumerId)
      .neq("role", "sysadm");
    if (selectedDepartmentId) {
      usersQuery = usersQuery.eq("department_id", selectedDepartmentId);
    }

    void vehiclesQuery.then(({ count }) => {
      if (!cancelled) setVehiclesCount(count ?? 0);
    });
    void usersQuery.then(({ count }) => {
      if (!cancelled) setUsersCount(count ?? 0);
    });
    // The department's not-ended bookings, the same rule as AllBookingsPage.tsx's
    // own query. Only the selected department's card shows this count, so
    // there is nothing to count while no department is selected.
    if (selectedDepartmentId) {
      void supabase
        .from("bookings")
        .select("booking_id", { count: "exact", head: true })
        .eq("department_id", selectedDepartmentId)
        .or(`end.gte.${nowUtcIso()},end.is.null`)
        .then(({ count }) => {
          if (!cancelled) setBookingsCount(count ?? 0);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [costumerId, selectedDepartmentId]);

  const handleCreateDepartment = async () => {
    if (!costumerId) return;

    setIsSubmitting(true);
    setDepartmentError(null);

    const { error } = await supabase.from("departments").insert({ name: newDepartmentName.trim(), address: newDepartmentAddress.trim() || null, costumer_id: costumerId });

    if (error) {
      setDepartmentError(error.message);
      setIsSubmitting(false);
      return;
    }

    setIsSubmitting(false);
    setPendingAction(null);
    setIsAddingDepartment(false);
    setNewDepartmentName("");
    setNewDepartmentAddress("");
    await loadDepartments(costumerId);
  };

  const handleDeleteDepartment = async () => {
    if (!costumerId || !selectedDepartmentId) return;

    setIsSubmitting(true);
    setDepartmentError(null);

    // .select() so a row actually being deleted can be confirmed — RLS
    // (departments_protect_default_delete.sql) silently returns 0 rows
    // rather than an error if its "not the default department" check
    // blocks this, same as this app's other RLS gaps taught us to check
    // for explicitly rather than assume a no-error response means success.
    const { data, error } = await supabase
      .from("departments")
      .delete()
      .eq("department_id", selectedDepartmentId)
      .select("department_id");

    if (error) {
      setDepartmentError(error.message);
      setIsSubmitting(false);
      return;
    }
    if (!data || data.length === 0) {
      setDepartmentError("Denne afdeling kan ikke slettes.");
      setIsSubmitting(false);
      return;
    }

    setIsSubmitting(false);
    setPendingAction(null);
    setSelectedDepartmentId(null);
    await loadDepartments(costumerId);
  };

  const selectedDepartment = departments.find((department) => department.department_id === selectedDepartmentId) ?? null;



  /** A map marker tap: switch the header to the selected department, then open the vehicle (same switch-then-navigate as the buttons). */
  const openVehicle = (vehicleId: string) => openInScope(selectedDepartmentId, costumerId, `/vehicle-details/${vehicleId}`);
  /** A tap on a user in the Brugere list: switch the header to the selected department, then open the user. */
  const openUser = (userId: string) => openInScope(selectedDepartmentId, costumerId, `/user-details/${userId}`);
  /** Opens the create-user form in this department's scope, with the department preset as the new user's Hjemmeafdeling (UserDetailsPage's presetDepartmentId; user request 2026-12-28). */
  const createUser = () =>
    navigate("/user-details", { state: { ...scopeNavigationState(selectedDepartmentId, costumerId), presetDepartmentId: selectedDepartmentId } });

  return (
    <>
      <PageShell>
        <PageHeader
          title={pageTitle("Afdelingsadministration", costumerName)}
          koretoejNavigate={{ label: "Køretøjer", options: vehicleOptions, onSelect: (id) => navigate(`/vehicle-details/${id}`) }}
          brugerNavigate={{ label: "Brugere", options: userOptions, onSelect: (id) => navigate(`/user-details/${id}`) }}
          onSwitcherOpenChange={(open) => {
            if (open) setQuickJumpEnabled(true);
          }}
        />

        {/*
          Redesign 2026-12-23 (user gave free hands): one white sheet with two
          cards — the Afdelinger list (tap = select) and a card for the selected
          department with everything you can do with it. Kept on one page
          rather than split into list + detail pages: the department card is
          small, and a split would add a tap and a back-navigation to every
          visit. Sysadm-only: "+" on the list opens Opret afdeling, and the
          footer holds "Slet afdeling" (ConfirmDialog, UI rules).
        */}
        <SheetPanel
          footer={
            isSysadm && departments.length > 0 ? (
              <Button
                pill
                variant="danger"
                type="button"
                onClick={() => {
                  setDepartmentError(null);
                  setPendingAction("delete-department");
                }}
                disabled={!selectedDepartmentId}
                className="w-full"
              >
                Slet afdeling
              </Button>
            ) : undefined
          }
        >
          {/* The selected department's vehicles on a map, at the top (user request 2026-12-23); it fills exactly the height the cards below leave free (flex-1), so the page itself doesn't scroll on the phone (user request 2026-12-30). The floor min-h-32 (was min-h-56, which was more than the free height with 4 departments in the list) only matters on very short screens; the lists and settings that swap with the map use the same one, so the buttons below stay put. Fits all markers when it opens (key remounts it per department); a marker tap opens the vehicle, switching the header's Afdeling first like the buttons below. */}
          {selectedDepartment && showVehicleList && (
            <div className="relative flex min-h-32 flex-1 flex-col">
              <ListCard twoLine visibleRows="fill">
                {departmentVehicles.length === 0 && <ListCardMessage>Ingen køretøjer i afdelingen.</ListCardMessage>}
                {departmentVehicles.map((vehicle, index) => (
                  <ListCardRow
                    key={vehicle.vehicleId}
                    label={vehicle.plate}
                    sublabel={vehicle.vehicle || "—"}
                    onClick={() => openVehicle(vehicle.vehicleId)}
                    badges={
                      <>
                        {identByVehicleId[vehicle.vehicleId]?.blocked && <BlockedBadge />}
                        <VehicleStatusIcons vehicle={vehicle} healthIssues={healthEntries[index]?.issues ?? []} />
                      </>
                    }
                  />
                ))}
              </ListCard>
            </div>
          )}
          {selectedDepartment && topView === "users" && (
            <div className="relative flex min-h-32 flex-1 flex-col">
              {/* "+" opens Opret bruger with this department preset (user request 2026-12-28: the list had no way to create a user). */}
              <ListCard title="Brugere" twoLine visibleRows="fill" headerAction={<ListCardAddButton label="Opret bruger" onClick={createUser} />}>
                {departmentUsersError && <ListCardMessage error>{departmentUsersError}</ListCardMessage>}
                {!departmentUsersError && departmentUsers === null && <ListCardMessage>Indlæser…</ListCardMessage>}
                {departmentUsers?.length === 0 && <ListCardMessage>Ingen brugere i afdelingen.</ListCardMessage>}
                {departmentUsers?.map((user) => (
                  <ListCardRow
                    key={user.user_id}
                    label={user.full_name ?? "—"}
                    sublabel={[(useUserIdent ? user.user_ident || user.email : user.email) ?? "—", user.role].join(" · ")}
                    badges={user.deleted_at ? <BlockedBadge /> : undefined}
                    onClick={() => openUser(user.user_id)}
                  />
                ))}
              </ListCard>
            </div>
          )}
          {/* The settings scroll inside their own box (all the free height, like the map), so the department card with its buttons below always stays in view — without this the tall settings pushed the buttons off-screen and there was no way back to the map (user report 2026-12-23). */}
          {selectedDepartment && topView === "settings" && costumerId && (
            <ScrollArea outerClassName="-mx-1 min-h-32 flex-1 basis-0" className="flex flex-col gap-[10px] px-1">
              <DepartmentSettingsPanel
                key={selectedDepartment.department_id}
                departmentId={selectedDepartment.department_id}
                actionsContainer={settingsFooterElement}
                onSaved={() => void loadDepartments(costumerId)}
              />
            </ScrollArea>
          )}
          {/* The settings' Fortryd · Opdater pair is portalled here: right under the settings and above the department card, so the department buttons stay lowest (user request 2026-12-23), not in the sheet footer. */}
          {selectedDepartment && topView === "settings" && <div ref={setSettingsFooterElement} className="shrink-0" />}
          {selectedDepartment && topView === "map" && (
            <div className="relative isolate min-h-32 flex-1 overflow-hidden rounded-xl border border-brand-100">
              <LeafletMap
                key={selectedDepartment.department_id}
                lat={primaryPosition?.lat ?? DENMARK_CENTER.lat}
                lng={primaryPosition?.lng ?? DENMARK_CENTER.lng}
                zoom={primaryPosition ? 13 : 6}
                showMarker={Boolean(primaryPosition)}
                markerActive={primaryPosition ? activeVehicleIds.has(primaryPosition.vehicleId) : false}
                markerTooltip={primaryPosition ? vehicleLabel(primaryPosition.vehicleId) : undefined}
                onMarkerClick={primaryPosition ? () => openVehicle(primaryPosition.vehicleId) : undefined}
                extraMarkers={otherPositions.map((g) => ({
                  id: g.vehicleId,
                  lat: g.lat,
                  lng: g.lng,
                  tooltip: vehicleLabel(g.vehicleId),
                  onClick: () => openVehicle(g.vehicleId),
                  active: activeVehicleIds.has(g.vehicleId),
                }))}
                recenterFitsAllMarkers
                cluster
                permanentTooltips
                showMarkerIcon={false}
                className="absolute inset-0"
              />
              {!primaryPosition && <MapOverlayMessage>Ingen køretøjer med GPS-position i afdelingen</MapOverlayMessage>}
            </div>
          )}

          {/* The Afdelinger list is for the sysadm only (create/delete, user request 2026-12-23). An admin arrives with one department already chosen (the /admin Afdelinger dropdown, or the header's Afdeling select) and sees just that department's card; the header's Afdeling select switches to another. */}
          {isSysadm && (
            <ListCard
              title="Afdelinger"
              twoLine
              // 3 rows (user request 2026-12-30; was 5, then 4): leaves the height to the map above; the rest scroll inside the list.
              visibleRows={3}
              headerAction={
                isSysadm ? (
                  <ListCardAddButton
                    label="Opret afdeling"
                    onClick={() => {
                      setNewDepartmentName("");
                      setNewDepartmentAddress("");
                      setDepartmentError(null);
                      setIsAddingDepartment(true);
                    }}
                  />
                ) : undefined
              }
            >
              {departmentsLoading && <ListCardMessage>Indlæser…</ListCardMessage>}
              {!departmentsLoading && departmentsError && <ListCardMessage error>{departmentsError}</ListCardMessage>}
              {!departmentsLoading && !departmentsError && departments.length === 0 && <ListCardMessage>Ingen afdelinger fundet.</ListCardMessage>}
              {!departmentsLoading &&
                !departmentsError &&
                departments.map((department) => (
                  <ListCardRow
                    key={department.department_id}
                    label={department.name ?? "—"}
                    sublabel={department.address ?? "—"}
                    selected={selectedDepartmentId === department.department_id}
                    onClick={() => setSelectedDepartmentId(department.department_id)}
                  />
                ))}
            </ListCard>
          )}
          {!isSysadm && departmentsLoading && <p className="text-sm text-brand-500">Indlæser…</p>}
          {!isSysadm && departmentsError && <p className="text-sm text-red-700">{departmentsError}</p>}

          {/* The selected department's card: its name as the title (address as the note), then Køretøjer / Brugere (each swaps the map for that list; with counts) · Reservationer (opens the reservation list for this department) · Indstillinger (the map above replaced "Kort", 2026-12-23). Two by two, so the longer labels fit beside their counts. */}
          {!departmentsLoading && !departmentsError && selectedDepartment && (
            <TileCard title={selectedDepartment.name ?? "—"} note={selectedDepartment.address ?? undefined} icon={<BriefcaseIcon />}>
              <div className="grid grid-cols-2 gap-[10px]">
                {/* Køretøjer swaps the map above for the vehicle list (and back); it doesn't leave the page. Open = accent look, like the fold buttons on /new-vehicle. */}
                <Button
                  pill
                  type="button"
                  aria-pressed={showVehicleList}
                  onClick={() => setTopView((prev) => (prev === "vehicles" ? "map" : "vehicles"))}
                  className={`flex w-full items-center justify-center gap-1.5 ${showVehicleList ? "!border-accent-500 !bg-accent-50 !text-accent-700" : ""}`}
                >
                  Køretøjer
                  <CountBadge inline count={vehiclesCount} />
                </Button>
                {/* Brugere swaps the map for the department's user list (and back), like Køretøjer. */}
                <Button
                  pill
                  type="button"
                  aria-pressed={topView === "users"}
                  onClick={() => setTopView((prev) => (prev === "users" ? "map" : "users"))}
                  className={`flex w-full items-center justify-center gap-1.5 ${topView === "users" ? "!border-accent-500 !bg-accent-50 !text-accent-700" : ""}`}
                >
                  Brugere
                  <CountBadge inline count={usersCount} />
                </Button>
                {/* Reservationer leaves the page: it opens "Reservationer - Aktive" already set to this department (user request 2026-12-29). */}
                <Button
                  pill
                  type="button"
                  onClick={() => openInScope(selectedDepartmentId, costumerId, "/allbookings")}
                  className="flex w-full items-center justify-center gap-1.5"
                >
                  Reservationer
                  <CountBadge inline count={bookingsCount} />
                </Button>
                {/* Indstillinger swaps the map for the department's settings (and back), like Køretøjer/Brugere; Fortryd · Opdater then sit in the footer. */}
                <Button
                  pill
                  type="button"
                  aria-pressed={topView === "settings"}
                  onClick={() => setTopView((prev) => (prev === "settings" ? "map" : "settings"))}
                  className={`flex w-full items-center justify-center gap-1.5 ${topView === "settings" ? "!border-accent-500 !bg-accent-50 !text-accent-700" : ""}`}
                >
                  Indstillinger
                  {/* Gear icon in the slot where Køretøjer/Brugere show their count (user request 2026-12-27). */}
                  <GearIcon className="h-4 w-4 shrink-0" />
                </Button>
              </div>
            </TileCard>
          )}
        </SheetPanel>
      </PageShell>

      {/* Opret afdeling (sysadm): Navn * and Adresse, Fortryd · Opret. Not destructive, so no extra ConfirmDialog (UI rules). */}
      {isAddingDepartment && (
        <Modal onDismiss={isSubmitting ? undefined : () => setIsAddingDepartment(false)}>
          <div className="flex flex-col gap-3">
            <h2 className="text-base font-semibold text-brand-900">Opret afdeling</h2>
            <StackedField label="Navn *">
              <input
                type="text"
                value={newDepartmentName}
                onChange={(e) => setNewDepartmentName(e.target.value)}
                className={STACKED_INPUT_CLASS}
                autoFocus
              />
            </StackedField>
            <StackedField label="Adresse">
              <input type="text" value={newDepartmentAddress} onChange={(e) => setNewDepartmentAddress(e.target.value)} className={STACKED_INPUT_CLASS} />
            </StackedField>
            {departmentError && <p className="text-sm text-red-700">{departmentError}</p>}
            <div className="grid grid-cols-2 gap-[10px]">
              <Button pill type="button" onClick={() => setIsAddingDepartment(false)} disabled={isSubmitting}>
                Fortryd
              </Button>
              <Button pill variant="primary" type="button" onClick={() => void handleCreateDepartment()} disabled={!canSubmitDepartment || isSubmitting}>
                {isSubmitting ? "Opretter…" : "Opret"}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {pendingAction === "delete-department" && (
        <ConfirmDialog
          message={`Er du sikker på, at du vil slette afdelingen ${selectedDepartment?.name ?? ""}?`}
          error={departmentError}
          cancelLabel="Fortryd"
          confirmLabel="Slet"
          onCancel={() => setPendingAction(null)}
          onConfirm={() => void handleDeleteDepartment()}
          isPending={isSubmitting}
          confirmPendingLabel="Sletter…"
        />
      )}
    </>
  );
}
