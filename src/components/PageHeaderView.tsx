// The header block shown at the top of every page (logo, "Log ud", the "i"
// about-button, and the role/afdeling row), props-only: auth state comes in
// as the `auth` prop and every navigation goes through `onNavigate`. The app
// renders it via PageHeader.tsx, which supplies both from useAuth()/
// useNavigate() so pages need no wiring. Split out 2026-12-18 (originally for
// the Claude Design library, retired 2026-12-23) to keep the markup free of
// AuthContext/Supabase/react-router. This is still the single source of truth
// for that layout; changing it here changes it everywhere. Its three parts
// live in their own files (code review 2026-12-27, L23):
// PageHeaderTopIconRow (logo + icon buttons), PageHeaderDepartmentSelect
// (the title bar's Afdeling dropdown) and PageHeaderFilterPopup (the funnel
// button and its popup).
import { useMemo, useState, type ReactNode } from "react";
// Type-only: erased at build time, so this does not load AuthContext/Supabase.
import type { DepartmentOption, Profile } from "../contexts/AuthContext";
import { formatRoleLabel, isSysadm } from "../lib/roles";
import { ConfirmDialog } from "./ConfirmDialog";
import { PageHeaderTopIconRow } from "./PageHeaderTopIconRow";
import { PageHeaderDepartmentSelect } from "./PageHeaderDepartmentSelect";
import { PageHeaderFilterPopup } from "./PageHeaderFilterPopup";

/**
 * One page-owned, non-persisted filter field surfaced inside the title
 * bar's filter popup alongside Kunde/Afdeling — Bruger (AllBookingsPage.tsx/
 * DepartmentPage.tsx) and Køretøj (VehiclesPage.tsx/FleetManagementPage.tsx/
 * AllBookingsPage.tsx). The page itself still owns the state/option list/
 * scoping logic entirely; this is purely "render my own filter's <select>
 * inside your popup instead of a separate funnel popup of my own." Unlike
 * Kunde/Afdeling, nothing here is persisted (see the filter-redesign work's
 * own decision on this) — value/onChange are just this page's own useState,
 * passed straight through.
 */
export interface PageHeaderFilterField {
  /** Field label, e.g. "Bruger" or "Bruger-ID" (AllBookingsPage.tsx toggles this based on useUserIdent). */
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}

/**
 * One page-owned "quick jump" field surfaced inside the title bar's
 * filter popup — Køretøjer/Brugere on AdminFrontpage.tsx, which (unlike
 * VehiclesPage.tsx/DepartmentPage.tsx) shows no vehicle/user LIST of its
 * own to narrow with PageHeaderFilterField; picking one instead navigates
 * straight to that specific vehicle's/user's own detail page. Genuinely
 * different semantics from PageHeaderFilterField, not just a rename:
 * there's no persisted "current selection" to hold (the page navigates
 * away the instant one is picked) and thus no value/reset participation —
 * the <select> stays permanently on its own blank placeholder option.
 */
export interface PageHeaderNavigateField {
  /** Field label, e.g. "Køretøjer" or "Brugere". */
  label: string;
  options: { value: string; label: string }[];
  onSelect: (value: string) => void;
}

/**
 * TestCenterPage.tsx-only variant of the same "quick jump" idea as
 * PageHeaderNavigateField above, but for the Kunde <select> specifically —
 * that page has no Kunde/Afdeling scoping concept of its own at all (its
 * commands address a vehicle directly by plate/2hire id), so repurposing
 * the header's existing Kunde field to jump straight to that Kunde's own
 * /costumer-details is more useful there than the normal persisted-switch
 * behavior every other page relies on. Uses the same kundeOptions this
 * component already computes for the normal Kunde <select> — the page only
 * supplies where a pick should go, not the option list itself.
 */
export interface PageHeaderKundeNavigateField {
  onSelect: (costumerId: string) => void;
}

/**
 * CostumerAdministrationPage.tsx-only: the same "quick jump" repurposing as
 * PageHeaderKundeNavigateField above, but for the Afdeling <select> — that
 * page's own flat, costumer-agnostic list has no Kunde/Afdeling scoping
 * concept either, so picking a department there jumps straight to
 * /department-details with it pre-selected instead of persisting a scope
 * switch. Handed the full DepartmentOption (not just its id) since the
 * page needs that department's own costumerId/costumerName too, to build
 * DepartmentDetailsPage.tsx's own router-state contract.
 */
export interface PageHeaderAfdelingNavigateField {
  onSelect: (department: DepartmentOption) => void;
}

/**
 * The slice of AuthContext's value the header reads (PageHeader.tsx passes
 * useAuth()'s full value, which satisfies this). Outside the app (design
 * previews) pass a plain object; isFullyAuthenticated false gives the
 * logged-out header (logo, reload, "i" only).
 */
export interface PageHeaderAuth {
  isFullyAuthenticated: boolean;
  /** The signed-in user; only role/user_id/full_name/email are read. */
  profile: Pick<Profile, "role" | "user_id" | "full_name" | "email"> | null;
  /** The page's department name (null = "Alle" for a sysadm). */
  afdeling: string | null;
  afdelingId: string | null;
  /** The page's Kunde name/id (null = "Alle" for a sysadm). */
  costumerName: string | null;
  costumerId: string | null;
  /** Departments offered by the title bar's Afdeling choice (and, for a sysadm, the Kunder derived from them). */
  availableDepartments: DepartmentOption[];
  /** Sets the page's Kunde/Afdeling (see AuthContext's switchDepartment). */
  switchDepartment: (departmentId: string | null, costumerId?: string | null) => Promise<string | null>;
  /** Non-sysadm's "Alle mine afdelinger" for the current page (see AuthContext.tsx). */
  afdelingScopedToAllGrants: boolean;
  setAfdelingScopedToAllGrants: (value: boolean) => void;
  signOut: () => Promise<void>;
}

/** The page-facing props: everything a page passes to <PageHeader />. */
export interface PageHeaderProps {
  compact?: boolean;
  /** The page's screen name (e.g. "Reservationsdetaljer"). When set, it is rendered as the header's bottom row: a white 40px bar with brand-100 top/bottom borders and the name as the page's <h1>. Every page passes its own. */
  title?: string;
  /** Optional content at the right end of the title bar, e.g. VehicleDetailsPage.tsx's status icon band (user request 2026-12-23). Shown only with `title`. */
  titleAside?: ReactNode;
  /** Always mobile-first: keeps the title at its phone size (15 px) on wide screens too, instead of 18 px from md up. PageHeader sets it from the enclosing PageShell's `narrow`. */
  narrow?: boolean;
  /** The wide-format switch: a round icon button in the top row, after Genindlæs, shown in 480 px+ windows only (CSS min-[480px]:). `wide` says which way it switches (WidenIcon, arrows out to the corners, to go wide; NarrowIcon, arrows in from the corners, to go back to the phone layout). PageHeader sets it unless the PageShell has allowWide={false} (see useWideLayout.ts). */
  layoutToggle?: { wide: boolean; onToggle: () => void };
  /** Pages that work in one department at a time (lists, Opret reservation, Afdelingsindstillinger …) pass this to get the department choice in the title bar: an Afdeling dropdown for a user/admin with more than one department, and Kunde + Afdeling inside the title-bar filter popup for a sysadm. The choice is the page's own (AuthContext's switchDepartment, kept in the page's history entry — see lib/pageScope.ts). `allowAll` adds "Alle mine afdelinger" (sysadm: "Alle"); list pages use it. `unsavedChanges` (e.g. Afdelingens indstillinger with edits not yet saved by Opdater): a department switch then asks first (ConfirmDialog), and the edits are discarded only on Bekræft — code review M16. */
  departmentPicker?: { allowAll?: boolean; unsavedChanges?: boolean };
  rolleFilter?: PageHeaderFilterField;
  brugerFilter?: PageHeaderFilterField;
  navnFilter?: PageHeaderFilterField;
  koretoejFilter?: PageHeaderFilterField;
  koretoejNavigate?: PageHeaderNavigateField;
  brugerNavigate?: PageHeaderNavigateField;
  kundePage?: { costumerId: string; onAlle: () => void };
  kundeNavigate?: PageHeaderKundeNavigateField;
  afdelingNavigate?: PageHeaderAfdelingNavigateField;
  /** Fires whenever the title-bar filter popup opens/closes — optional, purely so a page whose koretoejNavigate/brugerNavigate options come from an otherwise-unconditional fetch (see useCostumerQuickJumpOptions) can defer that fetch until the popup is actually opened at least once, instead of firing it on every mount regardless of whether the admin ever opens the popup at all. */
  onSwitcherOpenChange?: (open: boolean) => void;
}

/** PageHeaderView's props: the page-facing props plus the app wiring PageHeader.tsx supplies. */
export interface PageHeaderViewProps extends PageHeaderProps {
  /** Auth state (see PageHeaderAuth). */
  auth: PageHeaderAuth;
  /** Called for every navigation: a path (logo → home, settings, /about, "/" with replace after Log ud) or -1 for the Tilbage button. */
  onNavigate: (to: string | number, options?: { replace?: boolean }) => void;
}

/** Standard page header (props-only view; the app uses PageHeader.tsx, which wires auth/navigation in): logo, then the top icon row — Log ud and Tilbage (logged in only), Genindlæs (always; the fixed-position body means iOS has no pull-to-refresh), the wide-format switch, Indstillinger (logged in only — role "user" goes straight to their personal settings; admin/sysadm get a small menu with both their personal and their department/FLEETii-wide settings, see settingsMenuItemsForRole) and "Om FLEETii" — then the role/user and "Afdeling:" line, and the page's title bar.
 *
 * Department choice (simple department selection, 2026-12-27 — replaced the
 * persisted "Data Filter" funnel in the top row): it lives in the TITLE BAR
 * and only on pages that ask for it (`departmentPicker`). A user/admin with
 * more than one department gets a plain Afdeling dropdown there; a sysadm
 * gets Kunde + Afdeling inside the title bar's filter popup. The choice is
 * the page's own (kept in its history entry, see lib/pageScope.ts) and the
 * "Afdeling:" line shows it. The same popup also holds a page's own extra
 * filters/quick jumps (below); the funnel button appears only when the popup
 * has something in it.
 *
 * `compact` (BookingPage.tsx/BookingsPage.tsx's mobile-first layout only —
 * every other page stays the full header): shrinks the logo and drops the
 * role/afdeling text row below it, since that context is either obvious
 * (role "user", the only role reaching a compact page) or already shown
 * elsewhere on those pages. Every icon button and its dropdown/menu logic is
 * untouched — same state, same handlers — only the two things named above
 * change, so there's nothing to duplicate on the compact pages.
 *
 * `rolleFilter`/`brugerFilter`/`navnFilter`/`koretoejFilter` (optional,
 * page-supplied — see PageHeaderFilterField): when given, render as extra
 * labeled <select> fields in the title bar's filter popup below Kunde/
 * Afdeling, in that fixed order (Rolle > Bruger/Navn hierarchy first, then
 * Køretøj, a separate axis) — letting that one popup double as the page's
 * whole "narrow what I'm looking at" control instead of a separate funnel
 * popup. Absent on pages with no such concept (e.g. VehiclesPage.tsx has
 * no Bruger/Rolle/Navn).
 *
 * `koretoejNavigate`/`brugerNavigate` (optional, page-supplied — see
 * PageHeaderNavigateField): render right after the filter fields above,
 * always in that order — AdminFrontpage.tsx's own "Køretøjer"/"Brugere"
 * quick-jump to a specific vehicle's/user's detail page, since that page
 * shows no list of its own to filter.
 *
 * `kundeNavigate` (optional, page-supplied — TestCenterPage.tsx/
 * AdminFrontpage.tsx only, see PageHeaderKundeNavigateField): those pages
 * have no Kunde/Afdeling choice of their own, so the popup's Kunde <select>
 * becomes a straight jump to that Kunde's own /costumer-details (with an
 * "Alle" entry that resets the page's Kunde in place).
 *
 * `kundePage` (optional, page-supplied — CostumerDetailsPage.tsx only): for a
 * page that shows ONE specific costumer regardless of the global scope.
 * `costumerId` is that page's costumer, shown as the (non-navigate) Kunde
 * <select>'s value instead of the global scope — which can still be "Alle"
 * there (opening a costumer from the front page's jump menu doesn't change the
 * scope), and previously made the select fall back to displaying its FIRST
 * option, i.e. an unrelated costumer. `onAlle` is what picking "Alle" does
 * on that page (there is no "all costumers" view of a single-costumer page).
 *
 * `title` (optional, page-supplied — every page passes its screen name):
 * rendered last, below the role/afdeling row, as a white 40px bar with a
 * 1px brand-100 (#e3e7eb) top and bottom border, 20px side padding, and the
 * name as the page's <h1> (15px bold, 18px from md up unless `narrow`, brand-800). Shown
 * logged in or out, and on compact pages too. `titleAside` goes at the
 * bar's right end.
 *
 * `afdelingNavigate` (optional, page-supplied — CostumerAdministrationPage.tsx
 * only, see PageHeaderAfdelingNavigateField): same repurposing as
 * `kundeNavigate`, but for the Afdeling <select>. */
export function PageHeaderView({
  compact = false,
  title,
  titleAside,
  narrow = false,
  layoutToggle,
  departmentPicker,
  rolleFilter,
  brugerFilter,
  navnFilter,
  koretoejFilter,
  koretoejNavigate,
  brugerNavigate,
  kundePage,
  kundeNavigate,
  afdelingNavigate,
  onSwitcherOpenChange,
  auth,
  onNavigate,
}: PageHeaderViewProps) {
  const {
    signOut,
    profile,
    afdeling,
    afdelingId,
    costumerName,
    costumerId,
    availableDepartments,
    switchDepartment,
    afdelingScopedToAllGrants,
    setAfdelingScopedToAllGrants,
    isFullyAuthenticated,
  } = auth;
  /** Same name as the useNavigate() result this body used before the split, so every call below reads unchanged. */
  const navigate = onNavigate;

  /** Sysadm: Kunde/Afdeling are chosen inside the filter popup (with "Alle" = afdelingId null). Every other role has a fixed Kunde and gets a plain Afdeling dropdown in the title bar instead. */
  const canSwitchToAll = isSysadm(profile?.role);
  const allowAll = Boolean(departmentPicker?.allowAll);

  /** Sysadm-only: every distinct Kunde availableDepartments spans, for the Kunde <select> below — deduped by costumerId (the grouping key, not costumerName, which can collide across costumers), sorted by name. Memoized: this component re-renders often (e.g. every popup open/close, or callers passing fresh inline filter-field props), and for a sysadm availableDepartments can span every department platform-wide — no need to redo the dedupe-and-sort on renders where it hasn't actually changed. */
  const kundeOptions = useMemo(
    () =>
      canSwitchToAll
        ? Array.from(
            new Map(
              availableDepartments
                .filter((d): d is typeof d & { costumerId: string } => Boolean(d.costumerId))
                .map((d) => [d.costumerId, d.costumerName ?? "Kunde"] as const),
            ).entries(),
          ).sort((a, b) => a[1].localeCompare(b[1]))
        : [],
    [canSwitchToAll, availableDepartments],
  );
  /** Options for the Afdeling <select> below — sysadm: every department under the currently-active Kunde (global costumerId), or every department platform-wide once Kunde is "Alle" (costumerId null); non-sysadm: their own grant list, unfiltered (they have no Kunde field to narrow by, and every entry is already within their one fixed costumer). Memoized for the same reason as kundeOptions above. */
  const afdelingOptions = useMemo(
    () => (canSwitchToAll ? availableDepartments.filter((d) => !costumerId || d.costumerId === costumerId) : availableDepartments),
    [canSwitchToAll, availableDepartments, costumerId],
  );

  /** Sets the page's Kunde/Afdeling (instant, nothing is saved — see AuthContext's switchDepartment). departmentId null = "Alle" (sysadm; with costumerId = "just this Kunde"). The popup stays open so a Kunde pick can be followed by an Afdeling pick. */
  const handleSwitch = (departmentId: string | null, costumerId?: string | null) => {
    guardSwitch(() => void switchDepartment(departmentId, costumerId));
  };

  /** A department switch waiting for the user's Bekræft while departmentPicker.unsavedChanges is set (see guardSwitch); null otherwise. */
  const [pendingSwitch, setPendingSwitch] = useState<(() => void) | null>(null);
  /** Runs a department switch at once, or — when the page has unsaved changes — only after the ConfirmDialog below is confirmed. Until then the selects stay on the current department (they are controlled by it). */
  const guardSwitch = (apply: () => void) => {
    if (departmentPicker?.unsavedChanges) setPendingSwitch(() => apply);
    else apply();
  };
  /** "Alle mine afdelinger" (non-sysadm), through the same unsaved-changes guard as handleSwitch. */
  const switchToAllGrants = () => guardSwitch(() => setAfdelingScopedToAllGrants(true));

  /** Non-sysadm: the title bar's own Afdeling dropdown (only worth showing with more than one department). */
  const showAfdelingSelect = Boolean(departmentPicker) && !canSwitchToAll && afdelingOptions.length > 1;
  /** Sysadm: Kunde (and, on a departmentPicker page, Afdeling) inside the filter popup. */
  const showKundeField = canSwitchToAll && (Boolean(departmentPicker) || Boolean(kundeNavigate) || Boolean(kundePage));
  const showAfdelingField = Boolean(afdelingNavigate) || (canSwitchToAll && Boolean(departmentPicker));
  /** The title bar's filter (funnel) button: only when its popup has something in it. */
  const showFilterButton =
    isFullyAuthenticated &&
    (showKundeField ||
      showAfdelingField ||
      Boolean(rolleFilter || brugerFilter || navnFilter || koretoejFilter || koretoejNavigate || brugerNavigate));

  return (
    <div className="mb-2 flex flex-col gap-2">
      <PageHeaderTopIconRow
        compact={compact}
        profile={profile}
        isFullyAuthenticated={isFullyAuthenticated}
        signOut={signOut}
        layoutToggle={layoutToggle}
        navigate={navigate}
      />
      {!compact && isFullyAuthenticated && (
        <div className="flex min-w-0 items-center justify-between gap-2">
          <p className="min-w-0 truncate text-[0.7rem] font-medium text-brand-600">{formatRoleLabel(profile?.role)}: {profile?.full_name ?? "—"} ({profile?.email ?? "—"})</p>
          <p className="shrink-0 truncate text-[0.7rem] font-medium text-brand-600">
            {isSysadm(profile?.role) ? (
              // Sysadm: always "Kunde/Afdeling", each "Alle" when unscoped —
              // "Alle/Alle" right after login, "{Kunde}/Alle" once a Kunde is
              // selected OR while viewing one Kunde's own page (kundePage —
              // the global scope can still be "Alle" there, see that prop).
              <>
                Afdeling:{" "}
                {kundePage
                  ? (kundeOptions.find(([id]) => id === kundePage.costumerId)?.[1] ?? costumerName ?? "Alle")
                  : (costumerName ?? "Alle")}
                /{afdeling ?? "Alle"}
              </>
            ) : (
              <>
                Afdeling: {costumerName ? `${costumerName}/` : ""}
                {/* Admin/user: afdeling is always a real department name (their active department — see AuthContext's afdelingId), so "—" only means missing data. Their own "Alle" is the client-only afdelingScopedToAllGrants, checked first since afdeling itself stays set while it's active. */}
                {afdelingScopedToAllGrants ? "Alle afdelinger" : (afdeling ?? "—")}
              </>
            )}
          </p>
        </div>
      )}
      {title && (
        <div className="flex h-10 min-w-0 items-center justify-between gap-3 border-y border-brand-100 bg-white px-5">
          <h1 className={`min-w-0 truncate text-[15px] font-bold text-brand-800 ${narrow ? "" : "md:text-[18px]"}`}>{title}</h1>
          {(titleAside || showAfdelingSelect || showFilterButton) && (
            <div className="flex shrink-0 items-center gap-3">
              {titleAside}
              {/* The page's department (user/admin with more than one): a plain dropdown, per the simple department selection (2026-12-27). "" = the Hjemmeafdeling's own value never occurs; "__alle__" = Alle mine afdelinger. */}
              {showAfdelingSelect && (
                <PageHeaderDepartmentSelect
                  afdelingId={afdelingId}
                  afdelingScopedToAllGrants={afdelingScopedToAllGrants}
                  afdelingOptions={afdelingOptions}
                  allowAll={allowAll}
                  handleSwitch={(departmentId) => handleSwitch(departmentId)}
                  switchToAllGrants={switchToAllGrants}
                />
              )}
              {showFilterButton && (
                // z-[1001]: Leaflet's own controls/panes reach z-index 1000 on
                // the map pages, and the popup must open above the map.
                <PageHeaderFilterPopup
                  showKundeField={showKundeField}
                  showAfdelingField={showAfdelingField}
                  canSwitchToAll={canSwitchToAll}
                  allowAll={allowAll}
                  costumerId={costumerId}
                  afdelingId={afdelingId}
                  afdelingScopedToAllGrants={afdelingScopedToAllGrants}
                  kundeOptions={kundeOptions}
                  afdelingOptions={afdelingOptions}
                  handleSwitch={handleSwitch}
                  switchToAllGrants={switchToAllGrants}
                  rolleFilter={rolleFilter}
                  brugerFilter={brugerFilter}
                  navnFilter={navnFilter}
                  koretoejFilter={koretoejFilter}
                  koretoejNavigate={koretoejNavigate}
                  brugerNavigate={brugerNavigate}
                  kundePage={kundePage}
                  kundeNavigate={kundeNavigate}
                  afdelingNavigate={afdelingNavigate}
                  onSwitcherOpenChange={onSwitcherOpenChange}
                />
              )}
            </div>
          )}
        </div>
      )}
      {pendingSwitch && (
        <ConfirmDialog
          message="Du har ændringer, der ikke er gemt. Skift afdeling og kassér dem?"
          confirmLabel="Skift afdeling"
          onCancel={() => setPendingSwitch(null)}
          onConfirm={() => {
            const apply = pendingSwitch;
            setPendingSwitch(null);
            apply();
          }}
        />
      )}
    </div>
  );
}
