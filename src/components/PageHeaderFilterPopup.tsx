// The title bar's filter (funnel) button and its popup: Kunde/Afdeling for a
// sysadm, a page's own extra filters (Rolle/Bruger/Navn/Køretøj) and quick
// jumps (Køretøjer/Brugere, Kunde/Afdeling jumps). Split out of
// PageHeaderView.tsx (code review 2026-12-27, L23); props-only. The field
// semantics are documented on PageHeaderView and its prop types.
import { useEffect, useState } from "react";
// Type-only: erased at build time, so this does not load AuthContext/Supabase.
import type { DepartmentOption } from "../contexts/AuthContext";
import type {
  PageHeaderAfdelingNavigateField,
  PageHeaderFilterField,
  PageHeaderKundeNavigateField,
  PageHeaderNavigateField,
} from "./PageHeaderView";
import { InlinePopup } from "./InlinePopup";
import { ClickOutsideOverlay } from "./ClickOutsideOverlay";

/** Option value for the "Alle" entry in the jump-to-Kunde menu (kundeNavigate) — a sentinel, since "" is that menu's own "Vælg…" placeholder and every other value is a real costumer id. */
const KUNDE_NAVIGATE_ALL = "__alle__";

interface PageHeaderFilterPopupProps {
  showKundeField: boolean;
  showAfdelingField: boolean;
  /** Sysadm: Kunde/Afdeling here switch the page's scope, with "Alle". */
  canSwitchToAll: boolean;
  allowAll: boolean;
  costumerId: string | null;
  afdelingId: string | null;
  afdelingScopedToAllGrants: boolean;
  /** [costumerId, name] pairs for the Kunde <select>. */
  kundeOptions: (readonly [string, string])[];
  afdelingOptions: DepartmentOption[];
  /** Sets the page's Kunde/Afdeling (through PageHeaderView's unsaved-changes guard). */
  handleSwitch: (departmentId: string | null, costumerId?: string | null) => void;
  switchToAllGrants: () => void;
  rolleFilter?: PageHeaderFilterField;
  brugerFilter?: PageHeaderFilterField;
  navnFilter?: PageHeaderFilterField;
  koretoejFilter?: PageHeaderFilterField;
  koretoejNavigate?: PageHeaderNavigateField;
  brugerNavigate?: PageHeaderNavigateField;
  kundePage?: { costumerId: string; onAlle: () => void };
  kundeNavigate?: PageHeaderKundeNavigateField;
  afdelingNavigate?: PageHeaderAfdelingNavigateField;
  onSwitcherOpenChange?: (open: boolean) => void;
}

/** The funnel button and its popup (see the file comment). The popup's selects are 44 px high (UI rules: touch targets at least 44 × 44 px; code review 2026-12-27). */
export function PageHeaderFilterPopup({
  showKundeField,
  showAfdelingField,
  canSwitchToAll,
  allowAll,
  costumerId,
  afdelingId,
  afdelingScopedToAllGrants,
  kundeOptions,
  afdelingOptions,
  handleSwitch,
  switchToAllGrants,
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
}: PageHeaderFilterPopupProps) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  useEffect(() => {
    onSwitcherOpenChange?.(switcherOpen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switcherOpen]);

  /** Whether a page's own filter field (Rolle/Bruger/Navn/Køretøj) is narrowing the list — the same set "Nulstil filter" resets. It colors the funnel button accent teal (UI rules: red only for problems, code review 2026-12-27). Kunde/Afdeling don't count: they are the page's department choice, which is always set. */
  const hasActiveFilter = Boolean(rolleFilter?.value || brugerFilter?.value || navnFilter?.value || koretoejFilter?.value);

  return (
    <div className="relative z-[1001]">
      <button
        type="button"
        onClick={() => setSwitcherOpen((open) => !open)}
        aria-label="Filter"
        aria-expanded={switcherOpen}
        className={`tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition ${
          hasActiveFilter
            ? "border-accent-500 bg-accent-50 text-accent-700 hover:bg-accent-100"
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
                className="mt-1 h-11 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 text-xs text-brand-800 outline-none focus:border-accent-500 disabled:cursor-not-allowed disabled:opacity-60"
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
                className="mt-1 h-11 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 text-xs text-brand-800 outline-none focus:border-accent-500 disabled:cursor-not-allowed disabled:opacity-60"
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
                onChange={(e) => {
                  const department = afdelingOptions.find((d) => d.department_id === e.target.value);
                  if (department) afdelingNavigate.onSelect(department);
                }}
                className="mt-1 h-11 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 text-xs text-brand-800 outline-none focus:border-accent-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <option value="">Vælg…</option>
                {afdelingOptions.map((department) => (
                  <option key={department.department_id} value={department.department_id}>
                    {!costumerId && department.costumerName ? `${department.costumerName}/${department.name}` : department.name}
                  </option>
                ))}
              </select>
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
                  else switchToAllGrants();
                  return;
                }
                // Picking a real department always wins outright
                // (costumerId omitted — AuthContext's buildScope
                // derives it from the department itself). Picking
                // "Alle" here instead preserves whichever Kunde is
                // currently active (the Kunde <select> above, or
                // "Alle" already if that's what it is) rather than
                // always fully unscoping — same "just this Kunde,
                // every department" state the Kunde <select>'s own
                // onChange sets, just reached from this field too.
                handleSwitch(departmentId, departmentId ? undefined : costumerId);
              }}
              className="mt-1 h-11 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 text-xs text-brand-800 outline-none focus:border-accent-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {/* "Alle" (the whole Kunde, or every Kunde) only on pages that allow it (departmentPicker.allowAll), and only with more than one real option — otherwise "Alle" and "that one department" are the same thing. */}
              {afdelingOptions.length > 1 && allowAll && <option value="">Alle</option>}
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
                  className="mt-1 h-11 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 text-xs text-brand-800 outline-none focus:border-accent-500"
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
                  className="mt-1 h-11 w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 text-xs text-brand-800 outline-none focus:border-accent-500"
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
  );
}
