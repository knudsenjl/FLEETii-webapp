// The admin home page ("/admin" — where RootRoute sends an admin after
// login). Pure navigation hub: no data fetching beyond the on-demand
// departments fetch and the sysadm-only costumers/installations
// fetches below, just links to every other admin-only section of the app.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { BlockedBadge } from "../components/BlockedBadge";
import { Button } from "../components/Button";
import { ActionCard } from "../components/ActionCard";
import { ListCard, ListCardAddButton, ListCardMessage, ListCardRow } from "../components/ListCard";
import { CalendarIcon, CarIcon, ChevronDownIcon, UsersIcon } from "../components/LineIcons";
import { InlinePopup } from "../components/InlinePopup";
import { CountBadge } from "../components/CountBadge";
import { PageSection } from "../components/PageSection";
import { ClickOutsideOverlay } from "../components/ClickOutsideOverlay";
import { useAuth } from "../contexts/AuthContext";
import { isDepartmentAdmin, isSysadm } from "../lib/roles";
import { supabase } from "../lib/supabase";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useCostumerQuickJumpOptions } from "../hooks/useCostumerQuickJumpOptions";
import { useOpenInScope } from "../hooks/useOpenInScope";
import { showsMissingTwoHireBadge } from "../lib/environment";
import { nowUtcIso } from "../lib/time";
import { withPageScope } from "../lib/pageScope";
import { useOwnDepartmentIds } from "../hooks/useEffectiveAfdelingId";
import { use2hireVehicle, useVehiclesLoading } from "../contexts/VehicleContext";

/**
 * The sysadm "TEST CENTER" button is hidden for now (2026-12-14, per user).
 * The /test-center page and route still exist (sysadm-only) and work by
 * typing the URL. Set back to true to show the button again.
 */
const SHOW_TEST_CENTER_BUTTON = false;

/** A row from the `costumers` table, for the embedded list below — same fields CostumerAdministrationPage.tsx's own full-page version fetches, so the object handed to CostumerDetailsPage via router state already has everything it displays. */
type Costumer = {
  costumer_id: string;
  name: string | null;
  deactivated_at: string | null;
  cvr: string | null;
  address_street: string | null;
  address_postal_city: string | null;
  address_country: string | null;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  /** Generated column (twohire_client_id/twohire_client_secret both set — see supabase/applied/costumers_add_has_twohire_credentials.sql). Never exposes the raw credential values, only whether they're both present — drives the "Mangler 2hire registrering" badge below. */
  has_twohire_credentials: boolean | null;
  /** Demo customer (supabase/applied/costumers_demo.sql). On staging, only demo customers get the 2hire badge (see showsMissingTwoHireBadge). */
  demo: boolean | null;
};

/**
 * Admin dashboard, in separate stacked panes: the reservation buttons
 * first, then the fleet buttons, then a role-specific pane (for an admin, a
 * 2x2 grid of big square buttons). Admin-only (see ProtectedRoute requireAdmin in
 * App.tsx). A "sysadm" also lands here after login now (same as a
 * regular admin — see App.tsx's RootRoute); for that role, the grid area
 * instead shows the costumer list embedded
 * directly (same table CostumerAdministrationPage.tsx's own full-page
 * version shows, "Kunde" as its own column header), with an "Opret kunde"
 * "+" in its header (straight to CostumerNewPage.tsx, same as
 * CostumerAdministrationPage.tsx's own), and a third pane below with
 * INSTALLATIONER/TEST CENTER — no separate hub page needed for
 * either, so a sysadm sees the actual customer list, and can start
 * creating a new one, the moment they land here rather than one more click
 * away. Per-costumer management (afdelinger/køretøjer/brugere) lives on
 * CostumerDetailsPage.tsx instead, reached by clicking a row here.
 * A plain "admin" instead gets the Organisation card (Afdelinger/Brugere,
 * with counts) and a dimmed RAPPORTER button (not implemented yet); since
 * 2026-12-23 these replace the old 2x2 count tiles (the Køretøjer count
 * moved to the Køretøjer card's Liste). A regular admin has no "home"
 * costumer's worth of separate customer navigation to go through first; a
 * sysadm has no "home" costumer of their own at all, so manages any given
 * costumer's equivalents through CostumerDetailsPage instead.
 * Afdelinger jumps straight to
 * DepartmentDetailsPage.tsx (see handleOpenDepartments below), which now
 * fetches that admin's own costumer's departments itself. For a regular
 * admin with more than one department grant, picking one in the title-bar
 * filter popup (afdelingNavigate below) jumps straight to
 * DepartmentDetailsPage.tsx too, pre-scoped to that department — same
 * repurposed-<select> pattern CostumerAdministrationPage.tsx's own
 * afdelingNavigate uses, restored 2026-09-14 (an earlier version of this
 * page instead left the select as a silent scope switch with no
 * navigation; the AFDELINGER button was the only way there). The same
 * title-bar filter popup also gets two regular-admin-only quick-jump fields,
 * "Køretøjer"/"Brugere" (see vehicleOptions/userOptions below, and
 * PageHeaderNavigateField) — since this page shows no vehicle/user list of
 * its own to click a row on, picking one there navigates straight to that
 * specific vehicle's/user's own detail page instead.
 */
export function AdminFrontpage() {
  const navigate = useNavigate();
  const { profile, costumerId, afdelingId, availableDepartments } = useAuth();
  /** Every costumer_orders row currently pending — an "Opret" row is deleted the moment its vehicle is fully registered (see VehicleCreatePage.tsx's handleRegisterVehicle), and a "Nedlæg" row once VehicleDeletePage.tsx's own delete-vehicle.mts call finishes, so any row still present here IS by definition unfinished. Drives the count badge on the "INSTALLATIONER" button below. sysadm only, fetched via count-only head:true so this doesn't pull every row's data just to size a badge. */
  const [pendingInstallationsCount, setPendingInstallationsCount] = useState<number | null>(null);
  const [costumers, setCostumers] = useState<Costumer[]>([]);
  const [costumersLoading, setCostumersLoading] = useState(false);
  const [costumersError, setCostumersError] = useState<string | null>(null);
  /** Whether the RAPPORTER button's "not implemented yet" InlinePopup is open — a plain click-to-toggle rather than a `title` tooltip, since hover has no equivalent on iOS/touch (see this project's own outline-button/InlinePopup conventions elsewhere, e.g. NewVehiclePage.tsx's "?" info popovers). */
  const [showRapporterInfo, setShowRapporterInfo] = useState(false);
  /** Row counts for the Organisation card's Brugere and the Køretøjer card's Køretøjer button — shown as a teal CountBadge after each button's label (moved there from the old count tiles, user request 2026-12-23). Counted over ALL the admin's own departments (user request 2026-12-30; was the Hjemmeafdeling only, which looked wrong next to "Afdelinger 6"), which is also how those pages open from here (openOwnList). Vehicles come from the already loaded fleet with /fleet-table's own rule, so a vehicle in two departments counts once. null until loaded (no badge yet); admins only. */
  const ownDepartmentIds = useOwnDepartmentIds();
  const fleet = use2hireVehicle();
  const fleetLoading = useVehiclesLoading();
  const vehiclesCount =
    !isDepartmentAdmin(profile?.role) || !ownDepartmentIds || fleetLoading
      ? null
      : fleet.filter((v) => v.departmentIds.some((id) => ownDepartmentIds.has(id))).length;
  const [usersCount, setUsersCount] = useState<number | null>(null);
  /** Active reservations (not yet ended, or open-ended) in all the admin's own departments: the count on the Køretøjer card's Reservationer, which opens /allbookings on "Alle mine afdelinger". Counted by the booking's own department_id, like /allbookings. null until loaded. */
  const [bookingsCount, setBookingsCount] = useState<number | null>(null);
  /** Whether afdelingId's (this admin's own CURRENT department's) department_settings shows Køretøj-ID/Bruger-ID — used only for the title-bar filter's quick-jump labels below, same fail-closed-to-plain-plate/email approximation DepartmentPage.tsx's own UNLOCKED mode uses when listing across more than one department at once (there's no single department's setting to apply costumer-wide here either). */
  const { useUserIdent, useVehicleIdent } = useIdentSettings(afdelingId);
  /** True once the title-bar filter popup has been opened at least once — see useCostumerQuickJumpOptions' own `enabled` doc comment for why this gates its fetch instead of firing unconditionally on mount. Sticky (never reset back to false): once fetched, the options stay valid via that hook's own re-fetch-on-dependency-change, so there's no reason to re-hide them behind `enabled` again on a later close. */
  const [quickJumpEnabled, setQuickJumpEnabled] = useState(false);
  const { vehicleOptions, userOptions } = useCostumerQuickJumpOptions(
    isDepartmentAdmin(profile?.role) ? costumerId : null,
    quickJumpEnabled,
    { useVehicleIdent, useUserIdent },
  );
  /** Opens another page in a given department — backs the Afdeling <select>'s afdelingNavigate and the Afdelinger dropdown below (see hooks/useOpenInScope.ts). */
  const openInScope = useOpenInScope();
  /** Whether the Organisation card's Afdelinger dropdown (the admin's granted departments) is open. */
  const [departmentMenuOpen, setDepartmentMenuOpen] = useState(false);

  useEffect(() => {
    if (!isDepartmentAdmin(profile?.role) || !ownDepartmentIds?.size) return;

    let cancelled = false;
    void supabase
      .from("user_profiles")
      .select("user_id", { count: "exact", head: true })
      .in("department_id", [...ownDepartmentIds])
      // Excludes sysadm — that role's own costumer_id is at most a leftover Data Filter
      // scope pointer left over from having switched Kunde at some point,
      // not real membership (same exclusion DepartmentPage.tsx's own
      // Brugere query and useCostumerQuickJumpOptions.ts already use) — a
      // sysadm who'd ever scoped into this costumer was otherwise counted
      // here but never actually listed on /department, so BRUGERE's own
      // badge could read one higher than the page it links to (2026-09-14 fix).
      .neq("role", "sysadm")
      .then(({ count }) => {
        if (!cancelled) setUsersCount(count ?? 0);
      });

    return () => {
      cancelled = true;
    };
  }, [profile?.role, ownDepartmentIds]);

  useEffect(() => {
    if (!isDepartmentAdmin(profile?.role) || !ownDepartmentIds?.size) return;

    let cancelled = false;
    void supabase
      .from("bookings")
      .select("booking_id", { count: "exact", head: true })
      .in("department_id", [...ownDepartmentIds])
      // "end >= now" OR "end is null" (open-ended), the same rule as AllBookingsPage.tsx's own query.
      .or(`end.gte.${nowUtcIso()},end.is.null`)
      .then(({ count }) => {
        if (!cancelled) setBookingsCount(count ?? 0);
      });

    return () => {
      cancelled = true;
    };
  }, [profile?.role, ownDepartmentIds]);

  useEffect(() => {
    if (!isSysadm(profile?.role)) return;

    let cancelled = false;
    void supabase
      .from("costumer_orders")
      .select("order_id", { count: "exact", head: true })
      .then(({ count }) => {
        if (!cancelled) setPendingInstallationsCount(count ?? 0);
      });

    setCostumersLoading(true);
    setCostumersError(null);
    void supabase
      .from("costumers")
      .select(
        "costumer_id, name, deactivated_at, cvr, address_street, address_postal_city, address_country, contact_person, phone, email, has_twohire_credentials, demo",
      )
      .order("name", { ascending: true })
      .returns<Costumer[]>()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          setCostumersError(error.message);
          setCostumersLoading(false);
          return;
        }
        setCostumers(data ?? []);
        setCostumersLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [profile?.role]);

  /**
   * Afdelinger's handler (user request 2026-12-23): the button is a dropdown
   * of the departments this admin holds a grant for (usually a handful), so
   * they go straight to one department on /department-details instead of
   * picking it from a list there first. With only one department there is
   * nothing to choose: it opens that one directly. Opening a department
   * carries that department in the new page's scope (openInScope), which is
   * what /department-details shows.
   */
  const handleOpenDepartments = () => {
    if (!costumerId) return;
    if (availableDepartments.length === 1) {
      openDepartment(availableDepartments[0].department_id);
      return;
    }
    setDepartmentMenuOpen((prev) => !prev);
  };

  /** Opens one department on /department-details, in that department's scope. */
  const openDepartment = (departmentId: string) => {
    setDepartmentMenuOpen(false);
    openInScope(departmentId, costumerId, "/department-details");
  };

  /** Opens a list page (Flådekort, Køretøjer, Reservationer, Brugere). An admin's opens on "Alle mine afdelinger" (user request 2026-12-30), matching the counts on this page; the list's own title-bar Afdeling dropdown narrows it to one department. With a single department AuthContext ignores allGrants, so nothing changes there. A sysadm's opens unscoped, on "Alle". */
  const openOwnList = (path: "/fleet-map" | "/fleet-table" | "/allbookings" | "/department") => {
    navigate(
      path,
      isDepartmentAdmin(profile?.role)
        ? { state: withPageScope(null, { departmentId: null, costumerId: null, allGrants: true }) }
        : undefined,
    );
  };

  return (
    <PageShell>
      {/*
            kundeNavigate (sysadm only): the sysadm branch of this page
            (costumer list + pendingInstallationsCount above) has no
            department choice of its own, so the title-bar filter's Kunde
            field is a quick jump, the same way as TestCenterPage.tsx's own
            header: picking a Kunde opens its /costumer-details.
          */}
          <PageHeader
            title={isSysadm(profile?.role) ? "Systemadministratorpanel" : "Administratorpanel"}
            koretoejNavigate={
              isDepartmentAdmin(profile?.role)
                ? { label: "Køretøjer", options: vehicleOptions, onSelect: (id) => navigate(`/vehicle-details/${id}`) }
                : undefined
            }
            brugerNavigate={
              isDepartmentAdmin(profile?.role)
                ? { label: "Brugere", options: userOptions, onSelect: (id) => navigate(`/user-details/${id}`) }
                : undefined
            }
            afdelingNavigate={
              isDepartmentAdmin(profile?.role)
                ? {
                    onSelect: (department) => openInScope(department.department_id, department.costumerId, "/department-details"),
                  }
                : undefined
            }
            kundeNavigate={
              isSysadm(profile?.role)
                ? { onSelect: (id) => navigate(`/costumer-details/${id}`) }
                : undefined
            }
            onSwitcherOpenChange={(open) => {
              if (open) setQuickJumpEnabled(true);
            }}
          />

          {/* One white box holding every card (user request 2026-12-23), like Reservationsdetaljer's single white panel with bordered tiles inside: the cards stack 10 px apart and the box scrolls when they don't fit. [&>*]:shrink-0 keeps a card from being squeezed (ListCard's inner list would otherwise give way). */}
          <PageSection className="gap-[10px] overflow-y-auto [&>*]:shrink-0">
            <>
              {/* Reservationer card (user request 2026-12-23, first step of an /admin redesign in the Reservationsdetaljer look): Drop-in = a booking for a walk-in visitor with no FLEETii account (DropInGuestPage.tsx), Opret = an ordinary booking (/reservation; was "Normal" until 2026-12-28). The list of reservations ("Vis alle") moved to the Køretøjer card below 2026-12-29. */}
              <ActionCard title="Reservationer" icon={<CalendarIcon />}>
                <Button pill type="button" onClick={() => navigate("/drop-in")}>
                  Drop-in
                </Button>
                <Button pill type="button" onClick={() => navigate("/reservation")}>
                  Opret
                </Button>
              </ActionCard>
            </>

            {/* Køretøjer card (user request 2026-12-23, same look as Reservationer above): Flådekort = Kort over køretøjer (/fleet-map), Køretøjer = the Køretøjer list (/fleet-table); renamed from Kort/Liste 2026-12-24. Reservationer = the active reservations (/allbookings; moved here from the card above, where it was "Vis alle", user request 2026-12-29). fitLabels: three equal buttons are too narrow for "Reservationer" with its count. */}
            <>
              <ActionCard title="Køretøjer" icon={<CarIcon />} fitLabels>
                <Button pill type="button" onClick={() => openOwnList("/fleet-map")}>
                  Flådekort
                </Button>
                <Button pill type="button" onClick={() => openOwnList("/fleet-table")} className="flex items-center justify-center gap-1.5">
                  Køretøjer
                  <CountBadge inline count={vehiclesCount} />
                </Button>
                <Button pill type="button" onClick={() => openOwnList("/allbookings")} className="flex items-center justify-center gap-1.5">
                  Reservationer
                  <CountBadge inline count={bookingsCount} />
                </Button>
              </ActionCard>
            </>

            {/* Organisation card (user request 2026-12-23, same look as the cards above): Afdelinger = the department page (handleOpenDepartments), Brugere = the users of all the admin's departments (/department). Admins only: both need the admin's own costumerId, which a sysadm doesn't have. */}
            {isDepartmentAdmin(profile?.role) && (
              <>
                <ActionCard title="Organisation" icon={<UsersIcon />}>
                  {/* Afdelinger: a dropdown of the admin's granted departments (see handleOpenDepartments). The count is the number of those departments. */}
                  <div className="relative">
                    <Button
                      pill
                      type="button"
                      onClick={handleOpenDepartments}
                      aria-expanded={departmentMenuOpen}
                      className="flex w-full items-center justify-center gap-1.5"
                    >
                      Afdelinger
                      <CountBadge inline count={availableDepartments.length} />
                      {availableDepartments.length > 1 && <ChevronDownIcon className="h-4 w-4" />}
                    </Button>
                    {departmentMenuOpen && (
                      <>
                        <ClickOutsideOverlay onClick={() => setDepartmentMenuOpen(false)} />
                        <ul className="absolute top-full left-0 z-20 mt-1 max-h-72 w-max max-w-[16rem] min-w-full divide-y divide-brand-100 overflow-y-auto rounded-xl border border-brand-100 bg-white shadow-lg">
                          {availableDepartments.map((department) => (
                            <li key={department.department_id}>
                              <button
                                type="button"
                                onClick={() => openDepartment(department.department_id)}
                                className="flex min-h-11 w-full items-center px-[14px] text-left text-sm text-brand-900 hover:bg-brand-50"
                              >
                                {department.name}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </div>
                  <Button pill type="button" onClick={() => openOwnList("/department")} className="flex items-center justify-center gap-1.5">
                    Brugere
                    <CountBadge inline count={usersCount} />
                  </Button>
                </ActionCard>
              </>
            )}

            {isDepartmentAdmin(profile?.role) && (
              <>
                {/* RAPPORTER: a full-width button like the sysadm's INSTALLATIONER (user request 2026-12-23), dimmed because reports aren't built yet; a tap shows "Ikke implementeret endnu" (tap pop-up, UI rules: no hover). */}
                <div className="relative">
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => setShowRapporterInfo((prev) => !prev)}
                    className="w-full opacity-50"
                  >
                    RAPPORTER
                  </Button>
                  {showRapporterInfo && <ClickOutsideOverlay onClick={() => setShowRapporterInfo(false)} />}
                  <InlinePopup visible={showRapporterInfo} align="right" message="Ikke implementeret endnu" />
                </div>
              </>
            )}

            {isSysadm(profile?.role) && (
              <>
                {/* Kunder card (user request 2026-12-23, same look as the cards above): the customer list. It fills all remaining height of the white box (user request 2026-12-29) and scrolls inside the card; min-h-56 keeps about 5 rows visible on a short screen, where the box scrolls instead. "+" opens Opret kunde. A row opens Kundedetaljer with the row's data in router state, as before. */}
                <div className="flex min-h-56 flex-1 flex-col">
                  <ListCard
                    title="Kunder"
                    visibleRows="fill"
                    headerAction={<ListCardAddButton label="Opret kunde" onClick={() => navigate("/costumer-new")} />}
                  >
                    {costumersLoading && <ListCardMessage>Indlæser kunder…</ListCardMessage>}
                    {!costumersLoading && costumersError && <ListCardMessage error>{costumersError}</ListCardMessage>}
                    {!costumersLoading && !costumersError && costumers.length === 0 && <ListCardMessage>Ingen kunder fundet.</ListCardMessage>}
                    {!costumersLoading &&
                      !costumersError &&
                      costumers.map((costumer) => (
                        <ListCardRow
                          key={costumer.costumer_id}
                          label={costumer.name ?? "—"}
                          onClick={() => navigate(`/costumer-details/${costumer.costumer_id}`, { state: { costumer } })}
                          badges={
                            <>
                              {costumer.deactivated_at && <BlockedBadge>Adgang blokeret</BlockedBadge>}
                              {showsMissingTwoHireBadge(costumer) && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[0.62rem] font-semibold uppercase tracking-wide text-amber-700">
                                  Mangler 2hire registrering
                                </span>
                              )}
                            </>
                          }
                        />
                      ))}
                  </ListCard>
                </div>

                <>
                  <div className="flex flex-col gap-3">
                    <Button
                      variant="secondary"
                      type="button"
                      onClick={() => navigate("/sysadm-installations")}
                      className="relative w-full"
                    >
                      INSTALLATIONER
                      {/* Accent, not red: pending installations are work to do, not a problem (UI rules; code review 2026-12-27). */}
                      {Boolean(pendingInstallationsCount) && (
                        <span className="absolute right-2 top-1/2 flex h-5 min-w-5 -translate-y-1/2 items-center justify-center rounded-full bg-accent-600 px-1 text-xs font-semibold text-white">
                          {pendingInstallationsCount}
                        </span>
                      )}
                    </Button>

                    {/* The sysadm list has its own page, tied to no customer (user decision 2026-12-29). */}
                    <Button variant="secondary" type="button" onClick={() => navigate("/sysadms")} className="w-full">
                      SYSTEMADMINISTRATORER
                    </Button>

                    {SHOW_TEST_CENTER_BUTTON && (
                      <Button
                        variant="secondary"
                        type="button"
                        onClick={() => navigate("/test-center")}
                        className="w-full"
                      >
                        TEST CENTER
                      </Button>
                    )}
                  </div>
                </>
              </>
            )}
          </PageSection>
    </PageShell>
  );
}
