// The header block shown at the top of every page (logo, "Log ud", the "i"
// about-button, and the role/afdeling row), props-only: auth state comes in
// as the `auth` prop and every navigation goes through `onNavigate`. The app
// renders it via PageHeader.tsx, which supplies both from useAuth()/
// useNavigate() so pages need no wiring. Split out 2026-12-18 (originally for
// the Claude Design library, retired 2026-12-23) to keep the markup free of
// AuthContext/Supabase/react-router. This is still the single source of truth
// for that layout; changing it here changes it everywhere.
import { GearIcon, NarrowIcon, WidenIcon } from "./LineIcons";
import { useEffect, useMemo, useState, type ReactNode } from "react";
// Type-only: erased at build time, so this does not load AuthContext/Supabase.
import type { DepartmentOption, Profile } from "../contexts/AuthContext";
import { formatRoleLabel, homePathForRole, isDepartmentAdmin, isSysadm } from "../lib/roles";
import { FleetiiLogoView } from "./FleetiiLogoView";
import { InlinePopup } from "./InlinePopup";
import { ClickOutsideOverlay } from "./ClickOutsideOverlay";

/** One entry in the settings button's dropdown menu (admin/sysadm only — see settingsMenuItemsForRole). */
type SettingsMenuItem = { label: string; path: string };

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
  /** True while onSelect's own async work (e.g. a useScopeSwitch call) is in flight — disables the <select> so a second pick can't fire an overlapping request. */
  disabled?: boolean;
  /** An error message from onSelect's own async work, shown via an InlinePopup under the field. */
  error?: string | null;
}

/**
 * The settings destination(s) for a given `user_profiles.role`. A plain
 * "user" (any non-"admin"/"sysadm" role, including null/undefined,
 * matching formatRoleLabel's convention) has only one settings page
 * (personal — self-view of "/user-details/:ownUserId", see
 * UserDetailsPage.tsx), so the settings button navigates straight there —
 * no menu. "admin"/"sysadm" have TWO: their own personal settings (same
 * self-view route) alongside their department/FLEETii-wide settings page —
 * hence a small menu instead of a single destination. `ownUserId` is the
 * viewing user's own user_id (profile.user_id) — needed here since the
 * personal-settings destination is no longer a fixed path.
 */
function settingsMenuItemsForRole(role: string | null | undefined, ownUserId: string | undefined): SettingsMenuItem[] {
  const personalSettingsPath = `/user-details/${ownUserId}`;
  if (isSysadm(role)) {
    return [
      { label: "Brugerindstillinger", path: personalSettingsPath },
      { label: "FLEETii-indstillinger", path: "/settings-superadmin" },
    ];
  }
  if (isDepartmentAdmin(role)) {
    return [
      { label: "Brugerindstillinger", path: personalSettingsPath },
      { label: "Afdelingsindstillinger", path: "/department-settings" },
    ];
  }
  return [];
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
  /** The wide-format switch: a round icon button in the top row, after Genindlæs, shown on 768 px+ screens only (CSS md:). `wide` says which way it switches (WidenIcon, arrows out to the corners, to go wide; NarrowIcon, arrows in from the corners, to go back to the phone layout). PageHeader sets it unless the PageShell has allowWide={false} (see useWideLayout.ts). */
  layoutToggle?: { wide: boolean; onToggle: () => void };
  /** Pages that work in one department at a time (lists, Opret reservation, Afdelingsindstillinger …) pass this to get the department choice in the title bar: an Afdeling dropdown for a user/admin with more than one department, and Kunde + Afdeling inside the title-bar filter popup for a sysadm. The choice is the page's own (AuthContext's switchDepartment, kept in the page's history entry — see lib/pageScope.ts). `allowAll` adds "Alle mine afdelinger" (sysadm: "Alle"); list pages use it. */
  departmentPicker?: { allowAll?: boolean };
  rolleFilter?: PageHeaderFilterField;
  brugerFilter?: PageHeaderFilterField;
  navnFilter?: PageHeaderFilterField;
  koretoejFilter?: PageHeaderFilterField;
  koretoejNavigate?: PageHeaderNavigateField;
  brugerNavigate?: PageHeaderNavigateField;
  hideAfdelingAlle?: boolean;
  hideAfdeling?: boolean;
  kundePage?: { costumerId: string; onAlle: () => void };
  kundeNavigate?: PageHeaderKundeNavigateField;
  afdelingNavigate?: PageHeaderAfdelingNavigateField;
  /** Fires whenever the title-bar filter popup opens/closes — optional, purely so a page whose koretoejNavigate/brugerNavigate options come from an otherwise-unconditional fetch (see useCostumerQuickJumpOptions) can defer that fetch until the popup is actually opened at least once, instead of firing it on every mount regardless of whether the admin ever opens Data Filter at all. */
  onSwitcherOpenChange?: (open: boolean) => void;
}

/** PageHeaderView's props: the page-facing props plus the app wiring PageHeader.tsx supplies. */
export interface PageHeaderViewProps extends PageHeaderProps {
  /** Auth state (see PageHeaderAuth). */
  auth: PageHeaderAuth;
  /** Called for every navigation: a path (logo → home, settings, /about, "/" with replace after Log ud) or -1 for the Tilbage button. */
  onNavigate: (to: string | number, options?: { replace?: boolean }) => void;
}

/** Option value for the "Alle" entry in the jump-to-Kunde menu (kundeNavigate) — a sentinel, since "" is that menu's own "Vælg…" placeholder and every other value is a real costumer id. */
const KUNDE_NAVIGATE_ALL = "__alle__";

/** Option value for "Alle mine afdelinger" in the title bar's Afdeling dropdown (every other value is a real department id). */
const AFDELING_ALL_GRANTS = "__alle__";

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
 * `hideAfdelingAlle` (optional, page-supplied — DepartmentDetailsPage.tsx
 * only): suppresses the Afdeling <select>'s own "Alle" option regardless of
 * afdelingOptions.length. That page's entire concept is managing exactly
 * ONE selected department at a time (selectedDepartmentId) — there's no
 * "all departments at once" mode for it to mean anything, unlike every
 * other page that reads this global scope, so offering "Alle" there is
 * simply a dead choice (see that page's own "Kunde changing to Alle...does
 * nothing" doc comment).
 *
 * `hideAfdeling`/`kundeNavigate` (optional, page-supplied —
 * TestCenterPage.tsx/AdminFrontpage.tsx only): those pages have no
 * Kunde/Afdeling scoping concept at all, so `hideAfdeling` drops the
 * Afdeling <select> entirely (not just its "Alle" option), and
 * `kundeNavigate` (see PageHeaderKundeNavigateField) repurposes the Kunde
 * <select> into a straight jump to that Kunde's own /costumer-details
 * instead of the normal persisted Kunde/Afdeling switch every other sysadm
 * page uses it for.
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
  hideAfdelingAlle = false,
  hideAfdeling = false,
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
  const [switcherOpen, setSwitcherOpen] = useState(false);
  useEffect(() => {
    onSwitcherOpenChange?.(switcherOpen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switcherOpen]);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const settingsMenuItems = settingsMenuItemsForRole(profile?.role, profile?.user_id);

  /** Sysadm: Kunde/Afdeling are chosen inside the filter popup (with "Alle" = afdelingId null). Every other role has a fixed Kunde and gets a plain Afdeling dropdown in the title bar instead. */
  const canSwitchToAll = isSysadm(profile?.role);
  const allowAll = Boolean(departmentPicker?.allowAll);

  /** Whether any page-local filter field (Rolle/Bruger/Navn/Køretøj) is currently narrowing the list — the same set "Nulstil filter" below resets. Drives the funnel button's own active-highlight (see its className below), same red/highlighted signal every per-page funnel-filter button gave before this control absorbed them. Deliberately does NOT include Kunde/Afdeling: those are now persisted, session-wide scope (switchDepartment) rather than an ephemeral filter, so a non-sysadm's everyday, always-on department scope would otherwise make this permanently "active" for them. */
  const hasActiveFilter = Boolean(rolleFilter?.value || brugerFilter?.value || navnFilter?.value || koretoejFilter?.value);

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
    void switchDepartment(departmentId, costumerId);
  };

  /** Non-sysadm: the title bar's own Afdeling dropdown (only worth showing with more than one department). */
  const showAfdelingSelect = Boolean(departmentPicker) && !canSwitchToAll && afdelingOptions.length > 1;
  /** Sysadm: Kunde (and Afdeling, unless hideAfdeling) inside the filter popup. */
  const showKundeField = canSwitchToAll && (Boolean(departmentPicker) || Boolean(kundeNavigate) || Boolean(kundePage));
  const showAfdelingField = Boolean(afdelingNavigate) || (canSwitchToAll && Boolean(departmentPicker) && !hideAfdeling);
  /** The title bar's filter (funnel) button: only when its popup has something in it. */
  const showFilterButton =
    isFullyAuthenticated &&
    (showKundeField ||
      showAfdelingField ||
      Boolean(rolleFilter || brugerFilter || navnFilter || koretoejFilter || koretoejNavigate || brugerNavigate));

  return (
    <div className="mb-2 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <FleetiiLogoView
          className={compact ? "h-6 w-auto shrink-0" : "h-8 w-auto shrink-0"}
          onClick={() => navigate(homePathForRole(profile?.role))}
        />
        {/* The top icon row (Log ud, Tilbage, Genindlæs, wide format, Indstillinger, Om FLEETii). UI rules: each round 36 px button gets an invisible 44 px tap area (tap-target-44 in index.css; gap-3 keeps neighbours' areas from overlapping), and no hover tooltips (no title attribute; aria-label names the button). */}
        <div className="flex items-center justify-end gap-3">
          {isFullyAuthenticated && (
            <button
              type="button"
              onClick={() => {
                // Every OTHER page redirects to "/" on its own the instant
                // isFullyAuthenticated flips false (ProtectedRoute's own
                // guard) — but AboutPage.tsx is the one deliberately public
                // route with no such guard, so signing out from there left
                // the admin stranded on /about, still logged out, with
                // nothing moving them back to the login screen. Navigating
                // explicitly here fixes that case without depending on
                // whichever page happened to render this button. Awaited
                // (not fire-and-forget) so isFullyAuthenticated has already
                // flipped false by the time we land on "/" — otherwise
                // RootRoute would see a still-authenticated profile there
                // for one render and bounce straight back to /admin or
                // /booking before the sign-out actually finished.
                void (async () => {
                  await signOut();
                  navigate("/", { replace: true });
                })();
              }}
              aria-label="Log ud"
              className="tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 transition hover:bg-brand-100"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4.5 w-4.5">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <path d="M16 17l5-5-5-5" />
                <path d="M21 12H9" />
              </svg>
            </button>
          )}
          {isFullyAuthenticated && (
            <button
              type="button"
              onClick={() => navigate(-1)}
              aria-label="Tilbage"
              className="tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 transition hover:bg-brand-100"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4.5 w-4.5">
                <path d="M19 12H5" />
                <path d="M12 19l-7-7 7-7" />
              </svg>
            </button>
          )}
          {/* Explicit reload — body is position:fixed (see index.css), so the
              actual page/document never scrolls and iOS's native
              pull-to-refresh has no scroll surface to hook onto here;
              confirmed this app-shell layout is genuinely incompatible with
              that gesture, not just an overscroll-behavior setting (see
              f1abec8's own commit message). A real window.location.reload(),
              one tap, works regardless of platform. Always shown (logged in
              or not), same as when this was first added — removed for a
              stretch, reinstated here right after Log ud. */}
          <button
            type="button"
            onClick={() => window.location.reload()}
            aria-label="Genindlæs siden"
            className="tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 transition hover:bg-brand-100"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4.5 w-4.5">
              <path d="M3 12a9 9 0 0 1 15.3-6.4L21 8" />
              <path d="M21 3v5h-5" />
              <path d="M21 12a9 9 0 0 1-15.3 6.4L3 16" />
              <path d="M3 21v-5h5" />
            </svg>
          </button>
          {/* Wide format on/off: an app-wide display choice, so it sits with the other app controls. Wide screens (768 px+) only — on a phone the pages are always the phone layout (useWideLayout.ts). */}
          {layoutToggle && (
            <button
              type="button"
              onClick={layoutToggle.onToggle}
              aria-label={layoutToggle.wide ? "Vis som på mobil" : "Vis i bred visning"}
              aria-pressed={layoutToggle.wide}
              className="tap-target-44 hidden h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 transition hover:bg-brand-100 md:flex"
            >
              {layoutToggle.wide ? <NarrowIcon className="h-4.5 w-4.5" /> : <WidenIcon className="h-4.5 w-4.5" />}
            </button>
          )}
          {isFullyAuthenticated && (
            // z-[1001]: above Leaflet's map controls (z-index 1000) on the map pages.
            <div className="relative z-[1001]">
              <button
                type="button"
                onClick={() =>
                  settingsMenuItems.length === 0
                    ? navigate(`/user-details/${profile?.user_id}`)
                    : setSettingsMenuOpen((open) => !open)
                }
                aria-label="Indstillinger"
                className="tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 transition hover:bg-brand-100"
              >
                <GearIcon className="h-4.5 w-4.5" />
              </button>
              {settingsMenuOpen && settingsMenuItems.length > 0 && (
                <>
                  <ClickOutsideOverlay onClick={() => setSettingsMenuOpen(false)} />
                  <div className="absolute right-0 top-full z-20 mt-2 w-56 overflow-hidden rounded-lg border border-brand-200 bg-white py-1 text-sm shadow-lg">
                    {settingsMenuItems.map((item) => (
                      <button
                        key={item.path}
                        type="button"
                        onClick={() => {
                          setSettingsMenuOpen(false);
                          navigate(item.path);
                        }}
                        className="block w-full truncate px-3 py-2 text-left text-brand-700 transition hover:bg-brand-50"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => navigate("/about")}
            aria-label="Om FLEETii"
            className="tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 font-serif text-base font-bold italic text-brand-700 transition hover:bg-brand-100"
          >
            i
          </button>
        </div>
      </div>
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
                <select
                  aria-label="Afdeling"
                  value={afdelingScopedToAllGrants ? AFDELING_ALL_GRANTS : (afdelingId ?? "")}
                  onChange={(e) => {
                    if (e.target.value === AFDELING_ALL_GRANTS) setAfdelingScopedToAllGrants(true);
                    else handleSwitch(e.target.value);
                  }}
                  className="tap-target-44 h-8 max-w-[9rem] truncate rounded-lg border border-brand-200 bg-brand-50/60 px-2 text-sm text-brand-800 outline-none focus:border-accent-500"
                >
                  {afdelingOptions.map((department) => (
                    <option key={department.department_id} value={department.department_id}>
                      {department.name}
                    </option>
                  ))}
                  {allowAll && <option value={AFDELING_ALL_GRANTS}>Alle mine afdelinger</option>}
                </select>
              )}
              {showFilterButton && (
                // z-[1001]: Leaflet's own controls/panes reach z-index 1000 on
                // the map pages, and the popup must open above the map.
                <div className="relative z-[1001]">
                  <button
                    type="button"
                    onClick={() => setSwitcherOpen((open) => !open)}
                    aria-label="Filter"
                    aria-expanded={switcherOpen}
                    className={`tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition ${
                      hasActiveFilter
                        ? "border-red-500 bg-red-50 text-red-600 hover:bg-red-100"
                        : "border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100"
                    }`}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4.5 w-4.5">
                      <polygon points="4 4 20 4 14 12.5 14 19 10 21 10 12.5 4 4" />
                    </svg>
                  </button>
                  {switcherOpen && <ClickOutsideOverlay onClick={() => setSwitcherOpen(false)} />}
              <InlinePopup
                visible={switcherOpen}
                align="right"
                message={
                  <>
                    {showKundeField && (
                      <label className="mb-2 block text-[0.7rem] font-semibold uppercase tracking-wide text-brand-800">
                        Kunde
                        {kundeNavigate ? (
                          <select
                            value=""
                            onChange={(e) => {
                              // "Alle" resets the global scope in place (no
                              // navigation) — otherwise a sysadm who had
                              // picked a Kunde (here or on
                              // CostumerDetailsPage, which hides "Alle")
                              // had no way back to "Alle" from the pages
                              // that use this jump-to-Kunde menu.
                              if (e.target.value === KUNDE_NAVIGATE_ALL) handleSwitch(null, null);
                              else if (e.target.value) kundeNavigate.onSelect(e.target.value);
                            }}
                            className="mt-1 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 py-1.5 text-xs text-brand-800 outline-none focus:border-accent-500 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <option value="">Vælg…</option>
                            {/* Only when a Kunde is actually selected — on "Alle" already there's nothing to reset. */}
                            {costumerId && <option value={KUNDE_NAVIGATE_ALL}>Alle</option>}
                            {kundeOptions.map(([id, name]) => (
                              <option key={id} value={id}>
                                {name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <select
                            value={kundePage?.costumerId ?? costumerId ?? ""}
                            onChange={(e) => {
                              if (!e.target.value && kundePage) kundePage.onAlle();
                              else handleSwitch(null, e.target.value || null);
                            }}
                            className="mt-1 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 py-1.5 text-xs text-brand-800 outline-none focus:border-accent-500 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {/* Nothing meaningful to choose between with 0-1 real options. On a kundePage, "Alle" runs that page's own onAlle instead of switching scope (see the prop's doc comment). */}
                            {kundeOptions.length > 1 && <option value="">Alle</option>}
                            {kundeOptions.map(([id, name]) => (
                              <option key={id} value={id}>
                                {name}
                              </option>
                            ))}
                          </select>
                        )}
                      </label>
                    )}
                    {showAfdelingField && (
                    <label className="relative mb-2 block text-[0.7rem] font-semibold uppercase tracking-wide text-brand-800">
                      Afdeling
                      {afdelingNavigate ? (
                        <>
                          <select
                            value=""
                            disabled={afdelingNavigate.disabled}
                            onChange={(e) => {
                              const department = afdelingOptions.find((d) => d.department_id === e.target.value);
                              if (department) afdelingNavigate.onSelect(department);
                            }}
                            className="mt-1 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 py-1.5 text-xs text-brand-800 outline-none focus:border-accent-500 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <option value="">Vælg…</option>
                            {afdelingOptions.map((department) => (
                              <option key={department.department_id} value={department.department_id}>
                                {!costumerId && department.costumerName ? `${department.costumerName}/${department.name}` : department.name}
                              </option>
                            ))}
                          </select>
                          <InlinePopup visible={Boolean(afdelingNavigate.error)} message={afdelingNavigate.error ?? ""} align="right" />
                        </>
                      ) : (
                        <select
                          value={!canSwitchToAll && afdelingScopedToAllGrants ? "" : (afdelingId ?? "")}
                          onChange={(e) => {
                            const departmentId = e.target.value || null;
                            if (!canSwitchToAll) {
                              // Non-sysadm: "Alle" can never be persisted (switchDepartment
                              // rejects departmentId=null for this role — their own department_id
                              // must always be a real one) — so this is a purely local,
                              // non-persisted override instead (see afdelingScopedToAllGrants'
                              // own doc comment in AuthContext.tsx). Picking a real department
                              // clears the override and persists as normal, same as before.
                              if (departmentId) handleSwitch(departmentId);
                              else setAfdelingScopedToAllGrants(true);
                              return;
                            }
                            // Picking a real department always wins outright
                            // (costumerId omitted — switch-department.mts
                            // derives it from the department itself). Picking
                            // "Alle" here instead preserves whichever Kunde is
                            // currently active (the Kunde <select> above, or
                            // "Alle" already if that's what it is) rather than
                            // always fully unscoping — same "just this Kunde,
                            // every department" state the Kunde <select>'s own
                            // onChange sets, just reached from this field too.
                            handleSwitch(departmentId, departmentId ? undefined : costumerId);
                          }}
                          className="mt-1 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 py-1.5 text-xs text-brand-800 outline-none focus:border-accent-500 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {/* Nothing meaningful to choose between with 0-1 real options — "Alle" and "that one department" (or no department at all) are the same thing, so hide the redundant choice. Shown for BOTH roles now — a non-sysadm's own "Alle" is just handled locally above (afdelingScopedToAllGrants) rather than persisted. Also hidden outright when hideAfdelingAlle is set (DepartmentDetailsPage.tsx — see its own doc comment), regardless of option count. */}
                          {afdelingOptions.length > 1 && allowAll && !hideAfdelingAlle && <option value="">Alle</option>}
                          {afdelingOptions.map((department) => (
                            <option key={department.department_id} value={department.department_id}>
                              {/* Kunde "Alle" (costumerId null): afdelingOptions spans every costumer platform-wide, so the same department name can recur under different Kunder — prefix with "Kunde/" to disambiguate, same "Kunde / Afdeling" convention as elsewhere (BookingDetailsPage.tsx/ReservationPage.tsx). Once a specific Kunde is picked, every option is already implicitly that one Kunde's own, so the plain name is enough. */}
                              {!costumerId && department.costumerName ? `${department.costumerName}/${department.name}` : department.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </label>
                    )}
                    {/* Rolle/Bruger/Navn/Køretøj — a page's own extra filter fields (see PageHeaderFilterField), always in this fixed order regardless of which ones a given page actually supplies, data-driven below rather than four near-identical copies. Each always offers "Alle" (a real <option value="">) regardless of its own options.length — every page supplying one of these resets its value back to "" the moment Kunde/Afdeling changes (a previously-picked value almost certainly doesn't belong to the new scope, see e.g. DepartmentPage.tsx's/VehiclesPage.tsx's own reset effects), so that "" needs a real option to land on even with only one real choice in view — hiding "Alle" would leave the browser defaulting to showing that sole option as if deliberately picked, the exact misleading state the reset is trying to avoid. Køretøj (the last of the four when present) skips the trailing mb-2 the other three carry. */}
                    {(
                      [
                        { key: "rolle", field: rolleFilter, marginBottom: true },
                        { key: "bruger", field: brugerFilter, marginBottom: true },
                        { key: "navn", field: navnFilter, marginBottom: true },
                        { key: "koretoej", field: koretoejFilter, marginBottom: false },
                      ] as const
                    ).map(
                      ({ key, field, marginBottom }) =>
                        field && (
                          <label
                            key={key}
                            className={`${marginBottom ? "mb-2 " : ""}block text-[0.7rem] font-semibold uppercase tracking-wide text-brand-800`}
                          >
                            {field.label}
                            <select
                              value={field.value}
                              onChange={(e) => field.onChange(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 py-1.5 text-xs text-brand-800 outline-none focus:border-accent-500"
                            >
                              <option value="">Alle</option>
                              {field.options.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        ),
                    )}
                    {/* Køretøjer/Brugere — AdminFrontpage.tsx's own "quick jump straight to one specific vehicle's/user's detail page" (see PageHeaderNavigateField), never present alongside the filter fields above (mutually exclusive per page), so their own mb-2/no-mb-2 spacing doesn't need to account for these two. Same data-driven rendering as the filter fields above. */}
                    {(
                      [
                        { key: "koretoejNavigate", field: koretoejNavigate, marginBottom: true },
                        { key: "brugerNavigate", field: brugerNavigate, marginBottom: false },
                      ] as const
                    ).map(
                      ({ key, field, marginBottom }) =>
                        field && (
                          <label
                            key={key}
                            className={`${marginBottom ? "mb-2 " : ""}block text-[0.7rem] font-semibold uppercase tracking-wide text-brand-800`}
                          >
                            {field.label}
                            <select
                              value=""
                              onChange={(e) => {
                                if (e.target.value) field.onSelect(e.target.value);
                              }}
                              className="mt-1 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 py-1.5 text-xs text-brand-800 outline-none focus:border-accent-500"
                            >
                              <option value="">Vælg…</option>
                              {field.options.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        ),
                    )}
                    {(rolleFilter?.value || brugerFilter?.value || navnFilter?.value || koretoejFilter?.value) && (
                      <button
                        type="button"
                        onClick={() => {
                          rolleFilter?.onChange("");
                          brugerFilter?.onChange("");
                          navnFilter?.onChange("");
                          koretoejFilter?.onChange("");
                        }}
                        className="mt-2 text-[0.7rem] font-medium text-accent-600 hover:underline"
                      >
                        Nulstil filter
                      </button>
                    )}
                  </>
                }
              />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
