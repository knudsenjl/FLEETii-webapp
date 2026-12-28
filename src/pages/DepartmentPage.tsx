import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { copyPageScope } from "../lib/pageScope";
import { isSysadm as isSysadmRole } from "../lib/roles";
import { isFleetiiCostumer } from "../lib/fleetiiCostumer";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { PageSection } from "../components/PageSection";
import { BlockedBadge } from "../components/BlockedBadge";
import { ListCard, ListCardAddButton, ListCardMessage, ListCardRow } from "../components/ListCard";
import { Button } from "../components/Button";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useEffectiveAfdelingId } from "../hooks/useEffectiveAfdelingId";
import { useResetOnScopeChange } from "../hooks/useResetOnScopeChange";
import { supabase } from "../lib/supabase";
import { pageTitle } from "../lib/pageTitle";

/** A row from the `user_profiles` table, as listed/selected on this page. department_name is resolved via the department_id FK's embedded join (see loadUsers) — used both for display in the list and passed through via router state to UserDetailsPage's create-user form. */
type ProfileRow = {
  user_id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  /** Company-wide "Bruger-ID" identifier (see supabase/applied/user_profiles_add_user_ident.sql) — optional, edited on UserDetailsPage. */
  user_ident: string | null;
  department_id: string | null;
  /** Fed through to UserDetailsPage via router state so its own targetCostumerId can resolve to this user's OWN costumer (not the viewing admin's) when editing — needed for a sysadm editing a user outside their (former) home costumer. */
  costumer_id: string | null;
  department_name: string | null;
  role: string;
  /** Set once "Bloker brugers adgang" has been used — see UserDetailsPage's own doc comment. Blocked users stay listed here (not hidden) so they can be reopened and unblocked. */
  deleted_at: string | null;
};

/** Raw shape of the Supabase query before flattening the embedded departments(name) relation into department_name. */
type ProfileQueryRow = {
  user_id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  user_ident: string | null;
  department_id: string | null;
  costumer_id: string | null;
  role: string;
  deleted_at: string | null;
  departments: { name: string } | null;
};

/** A row of the "Systemadministratorer" list (see DepartmentPage's own doc comment) — deliberately without department_id/costumer_id: for a sysadm those are only the leftover scope pointer from the retired Data Filter, never real membership, so they're neither shown nor fetched here. */
type SysadmRow = {
  user_id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  /** Set for a blocked sysadm — still listed, with the same "Blokeret" badge as the Brugere list above. */
  deleted_at: string | null;
};

/**
 * Admin "user management" page ("/department"): scoped to a target
 * costumer (the page's own costumerId) and, optionally, one specific
 * department within it (the page's afdelingId, membership-checked below):
 * the title-bar Afdeling dropdown, starting on the Hjemmeafdeling, or the
 * department the page was opened with (e.g. DepartmentDetailsPage.tsx's own
 * BRUGERE button — see lib/pageScope.ts). "Alle mine afdelinger" (a sysadm:
 * Afdeling "Alle") means "every user across the whole target costumer"
 * (CostumerDetailsPage's own BRUGERE button opens it that way).
 *
 * The users list follows that choice live, for BOTH Kunde and Afdeling.
 * RLS (can_access_department) is only the outer fence: an admin may see the
 * users of every department they belong to.
 *
 * Reaching this page with neither a costumerId a sysadm could resolve
 * nor one of their own (a regular admin always has one) redirects back to
 * "/admin" below. Click a row to open it in UserDetailsPage, which handles
 * editing (via update-user.mts, including that user's Rettigheder
 * overrides) and blocking/unblocking access (via delete-user.mts/
 * unblock-user.mts) from there, plus a link to create a new user. Blocked
 * users stay listed here rather than disappearing (a red "Blokeret" badge
 * appears next to their Rolle, same style as CostumerAdministrationPage's
 * own "Adgang blokeret" marker for a deactivated costumer), since blocking
 * is reversible and they need to stay reachable to unblock.
 *
 * Sysadms are never part of that users list (see loadUsers' own comment).
 * Instead, a sysadm viewing the internal FLEETii costumer (see
 * lib/fleetiiCostumer.ts) gets a second, view-only "Systemadministratorer"
 * list (ListCard) last on the page, listing every sysadm platform-wide. Only the
 * viewer's own row is clickable (it opens their own profile, where a sysadm
 * can edit their own Navn/E-mail/Telefon), and the page's
 * Afdeling/Rolle/Bruger/Navn filters don't apply to it. The "+" in its heading
 * opens UserDetailsPage's "Opret systemadministrator" form.
 */
export function DepartmentPage() {
  const { costumerId, costumerName, afdeling, profile, withCurrentScope, availableDepartments } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  /** Only emailWarning still travels via router state — see UserDetailsPage.tsx's create-success navigate — a one-off banner flag, unrelated to Kunde/Afdeling scope. */
  const state = location.state as { emailWarning?: boolean } | null;
  const emailWarning = state?.emailWarning ?? false;

  /** A sysadm has no costumer of their own — for them, targetCostumerId just follows the page's own Kunde choice directly. */
  const isSysadm = isSysadmRole(profile?.role);
  const targetCostumerId = costumerId;
  const targetCostumerName = isSysadm ? costumerName : null;

  /** See useEffectiveAfdelingId's own doc comment — shared with VehiclesPage.tsx/FleetManagementPage.tsx. */
  const effectiveAfdelingId = useEffectiveAfdelingId(targetCostumerId);
  const targetDepartmentId = effectiveAfdelingId;
  const targetDepartmentName = targetDepartmentId ? afdeling : null;

  /** Whether targetDepartmentId's OWN department_settings shows "Bruger-ID" (vs. plain E-mail) as the first column's value below — deliberately the LISTED department's own setting, not the viewing admin's currently-active one. Same "revert" pattern as AllBookingsPage.tsx: the column itself never disappears, only its value source swaps. UNLOCKED mode (targetDepartmentId null) has no single department's setting to apply across users from several departments at once, so useIdentSettings' own fail-closed default (plain E-mail) applies uniformly there instead. */
  const { useUserIdent } = useIdentSettings(targetDepartmentId);

  /** Redirects back to "/admin" if a sysadm reaches this page without even a costumer to scope to (e.g. a direct URL/refresh, router state lost) — this page has no "every costumer" fallback. A regular admin always has their own costumerId regardless of router state, so this never actually fires for them. */
  useEffect(() => {
    if (isSysadm && !targetCostumerId) {
      navigate("/admin", { replace: true });
    }
  }, [isSysadm, targetCostumerId, navigate]);

  /** The admin's own departments (Hjemmeafdeling + grants) as one stable string, for "Alle mine afdelinger" below — a string so the fetch effect doesn't re-run on every new array identity. */
  const ownDepartmentKey = availableDepartments.map((d) => d.department_id).sort().join(",");

  const [users, setUsers] = useState<ProfileRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isSysadm && !targetCostumerId) return;
    // Set by the cleanup when the scope changes again before this load
    // answers, so a slow answer for department A can't overwrite B's list
    // under B's title (code review 2026-12-27, L7).
    let cancelled = false;

    async function loadUsers() {
      setLoading(true);
      setError(null);

      // Explicit !user_profiles_department_id_fkey disambiguates the embed:
      // since user_departments_table.sql, PostgREST also sees an implicit
      // many-to-many user_profiles<->departments relationship via
      // user_departments, so a bare "departments(...)" is now ambiguous
      // (PGRST201) and fails outright — this pins it to the direct FK.
      let query = supabase
        .from("user_profiles")
        .select(
          "user_id, email, full_name, phone, user_ident, department_id, costumer_id, role, deleted_at, departments!user_profiles_department_id_fkey(name)",
        )
        // A sysadm's own department_id/costumer_id is at most a leftover
        // scope pointer from the retired Data Filter, never real department
        // membership — without this exclusion, a sysadm who once switched
        // their scope into this
        // department/costumer would show up in this list as if they were a
        // genuine assigned user of it.
        .neq("role", "sysadm")
        .order("full_name", { ascending: true });
      // LOCKED mode: scope straight to targetDepartmentId (a department_id
      // already determines its own costumer, so no separate costumer_id
      // filter is needed there). UNLOCKED mode, sysadm: scope to the
      // whole target costumer instead — RLS already lets that role read any
      // costumer, so without this the query would otherwise pull every user
      // platform-wide just to show one costumer's worth. "Alle mine
      // afdelinger", regular admin: their own departments only (Hjemmeafdeling
      // + grants). RLS lets an admin READ the whole costumer, but the
      // Functions only let them edit users of their own departments (code
      // review 2026-12-27, M1), so listing more would show users they can't
      // open and save.
      if (targetDepartmentId) {
        query = query.eq("department_id", targetDepartmentId);
      } else if (isSysadm && targetCostumerId) {
        query = query.eq("costumer_id", targetCostumerId);
      } else if (!isSysadm) {
        const ids = ownDepartmentKey.split(",").filter(Boolean);
        query = query.in("department_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
      }

      const { data, error: fetchError } = await query.returns<ProfileQueryRow[]>();
      if (cancelled) return;

      if (fetchError) {
        setError(fetchError.message);
        setLoading(false);
        return;
      }

      setUsers(
        (data ?? []).map(({ departments, ...rest }) => ({ ...rest, department_name: departments?.name ?? null })),
      );
      setLoading(false);
    }

    void loadUsers();
    return () => {
      cancelled = true;
    };
    // Re-fetches whenever the target scope itself changes (a different
    // department/costumer selected without a full remount, e.g. via browser
    // back/forward).
  }, [targetDepartmentId, targetCostumerId, isSysadm, ownDepartmentKey]);

  /** Whether the "Systemadministratorer" list is shown at all — only to a sysadm, and only while the page's Kunde is the internal FLEETii costumer. */
  const showSysadms = isSysadm && isFleetiiCostumer(targetCostumerId);
  const [sysadms, setSysadms] = useState<SysadmRow[]>([]);
  const [sysadmsLoading, setSysadmsLoading] = useState(false);
  const [sysadmsError, setSysadmsError] = useState<string | null>(null);

  /** Loads every sysadm platform-wide for the "Systemadministratorer" list — no costumer/department filter (a sysadm belongs to neither), and user_profiles' SELECT RLS already lets a sysadm read them all. Skipped entirely unless showSysadms. */
  useEffect(() => {
    if (!showSysadms) {
      setSysadms([]);
      return;
    }

    let cancelled = false;
    setSysadmsLoading(true);
    setSysadmsError(null);
    void supabase
      .from("user_profiles")
      .select("user_id, email, full_name, phone, deleted_at")
      .eq("role", "sysadm")
      .order("full_name", { ascending: true })
      .returns<SysadmRow[]>()
      .then(({ data, error: fetchError }) => {
        if (cancelled) return;
        if (fetchError) {
          setSysadmsError(fetchError.message);
        } else {
          setSysadms(data ?? []);
        }
        setSysadmsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [showSysadms]);

  // Server-side filtering above already scopes `users` to the right set for
  // either mode — kept as its own name (rather than using `users` directly
  // below) purely so the rest of this file's filter-chain reads the same as
  // before.
  const departmentUsers = users;

  /** Page-local, transient (not persisted) — all three surfaced inside PageHeader's title-bar filter popup as Rolle/Bruger/Navn <select> fields (see PageHeaderFilterField) rather than a separate funnel popup of this page's own; the popup is genuinely gone now, not just shrunk — nothing left here to give it a button for. */
  const [filterBruger, setFilterBruger] = useState("");
  const [filterNavn, setFilterNavn] = useState("");
  const [filterRolle, setFilterRolle] = useState("");
  /** Resets all three back to "Alle" whenever the Kunde/Afdeling scope itself changes — a previously-picked Rolle/Bruger/Navn almost certainly doesn't correspond to the NEW scope's users (the picked Bruger/Navn might not even be a user of the new department/costumer at all), so leaving them selected would silently show an empty or misleading result. Same reasoning/mechanism as VehiclesPage.tsx's/FleetManagementPage.tsx's/AllBookingsPage.tsx's own identical resets, now shared — see useResetOnScopeChange's own doc comment. */
  useResetOnScopeChange([targetCostumerId, effectiveAfdelingId], () => {
    setFilterRolle("");
    setFilterBruger("");
    setFilterNavn("");
  });

  /** Mirrors the Bruger column's own display logic (useUserIdent toggle) so the filter's dropdown values and matching always agree with what's actually shown in the list. */
  const brugerValue = (user: ProfileRow) => (useUserIdent ? user.user_ident || user.email : user.email) ?? "—";
  /** UNLOCKED mode only — the page's Afdeling (effectiveAfdelingId above) narrows departmentUsers before the Rolle > Bruger/Navn filter hierarchy below applies on top; LOCKED mode's departmentUsers is already just one department, so this is a no-op there. Kept as its own name purely so the rest of this file's filter-chain reads the same as before the local Afdeling picker was removed. */
  const afdelingScopedUsers = effectiveAfdelingId ? departmentUsers.filter((u) => u.department_id === effectiveAfdelingId) : departmentUsers;
  /**
   * The filter fields form a hierarchy — Rolle > Bruger/Navn — where each
   * field's own option list is scoped down by whatever is picked ABOVE it,
   * never by a field at its own level or below. Bruger and Navn sit at the
   * same bottom rung (both identify one specific user), so they share the
   * same scope rather than narrowing each other. All three now render
   * together in PageHeader's popup (see rolleFilter/brugerFilter/navnFilter
   * below), so the cross-fill onChange handlers below stay meaningful —
   * unlike a field split off into a physically separate popup, every pick
   * here is visible in the same place the others are.
   */
  const rolleScopedUsers = filterRolle ? afdelingScopedUsers.filter((u) => u.role === filterRolle) : afdelingScopedUsers;
  const roleOptions = Array.from(new Set(afdelingScopedUsers.map((u) => u.role))).sort();
  const brugerOptions = Array.from(new Set(rolleScopedUsers.map(brugerValue))).sort();
  const navnOptions = Array.from(new Set(rolleScopedUsers.map((u) => u.full_name ?? "—"))).sort();

  const filteredUsers = afdelingScopedUsers.filter(
    (u) =>
      (!filterBruger || brugerValue(u) === filterBruger) &&
      (!filterNavn || (u.full_name ?? "—") === filterNavn) &&
      (!filterRolle || u.role === filterRolle),
  );
  /** Drives the "Ingen brugere matcher filteret." vs. "Ingen brugere fundet." choice below — includes targetDepartmentId (a specific department narrower than the whole-costumer view), not just the page-local Rolle/Bruger/Navn filters: a department with genuinely zero users should read as "doesn't match this scope," not "nothing exists at all," since a different department under the same costumer might have plenty. */
  const hasActiveFilter = Boolean(filterBruger || filterNavn || filterRolle || targetDepartmentId);

  return (
    <PageShell minWidth0>
      <PageHeader
            title={pageTitle("Brugeradministration", targetCostumerName, targetDepartmentName)}
            departmentPicker={{ allowAll: true }}
            rolleFilter={{
              label: "Rolle",
              value: filterRolle,
              onChange: (value) => {
                setFilterRolle(value);
                setFilterBruger("");
                setFilterNavn("");
              },
              options: roleOptions.map((role) => ({ value: role, label: role })),
            }}
            brugerFilter={{
              label: "Bruger",
              value: filterBruger,
              onChange: (value) => {
                setFilterBruger(value);
                if (!value) return;
                // Bruger/Navn each identify one specific user, so — unlike
                // Rolle above — picking one flows UP the hierarchy instead
                // of down: it fills in Rolle (and the other of Bruger/Navn)
                // from that user's own actual values, even if those were
                // still "Alle" beforehand. Matched against the full
                // departmentUsers list (not the already-scoped option
                // source) since Bruger/Navn values (email/user_ident) are
                // unique per user, so the match is unambiguous regardless
                // of the current scope.
                const match = departmentUsers.find((u) => brugerValue(u) === value);
                if (match) {
                  setFilterRolle(match.role);
                  setFilterNavn(match.full_name ?? "—");
                }
              },
              options: brugerOptions.map((bruger) => ({ value: bruger, label: bruger })),
            }}
            navnFilter={{
              label: "Navn",
              value: filterNavn,
              onChange: (value) => {
                setFilterNavn(value);
                if (!value) return;
                // Same up-the-hierarchy fill as Bruger above. Names aren't
                // guaranteed unique the way email/user_ident is, so this
                // takes the first matching user — an accepted approximation
                // for this edge case.
                const match = departmentUsers.find((u) => (u.full_name ?? "—") === value);
                if (match) {
                  setFilterRolle(match.role);
                  setFilterBruger(brugerValue(match));
                }
              },
              options: navnOptions.map((navn) => ({ value: navn, label: navn })),
            }}
          />

          <PageSection>
            <div className="flex min-w-0 min-h-0 flex-1 flex-col gap-4">
              {/* The customer/department name is in the top title now (pageTitle), not in a second heading (user request 2026-12-23). */}

              {emailWarning && (
                <p className="text-sm text-red-600">
                  Brugeren blev oprettet, men velkomstmailen med login-oplysninger kunne ikke sendes. Giv brugeren adgangskoden på anden vis.
                </p>
              )}

              {/* Brugere card (user request 2026-12-23: the list layout from /admin's Kunder card), taking the pane's remaining height, with no heading of its own (the page title says it, user decision 2026-12-23; Systemadministratorer below keeps its heading to tell the two lists apart). Each row: Navn, with "Bruger · Afdeling · Rolle" as a second line; "Blokeret" badge for a deleted user. A row opens Brugerdetaljer, as before. */}
              <ListCard twoLine visibleRows="fill">
                {loading && <ListCardMessage>Indlæser brugere…</ListCardMessage>}
                {!loading && error && <ListCardMessage error>{error}</ListCardMessage>}
                {!loading && !error && filteredUsers.length === 0 && (
                  <ListCardMessage>
                    {departmentUsers.length > 0 && hasActiveFilter ? "Ingen brugere matcher filteret." : "Ingen brugere fundet."}
                  </ListCardMessage>
                )}
                {!loading &&
                  !error &&
                  filteredUsers.map((user) => (
                    <ListCardRow
                      key={user.user_id}
                      label={user.full_name ?? "—"}
                      sublabel={[(useUserIdent ? user.user_ident || user.email : user.email) ?? "—", user.department_name ?? "—", user.role]
                        .filter(Boolean)
                        .join(" · ")}
                      badges={user.deleted_at ? <BlockedBadge /> : undefined}
                      onClick={() => navigate(`/user-details/${user.user_id}`, { state: withCurrentScope({ user, returnTo: copyPageScope(location.state) }) })}
                    />
                  ))}
              </ListCard>

              <div className="flex gap-3">
                <Button variant="secondary" type="button" onClick={() => navigate("/user-details", { state: withCurrentScope({ returnTo: copyPageScope(location.state) }) })} className="flex-1">
                  Opret bruger
                </Button>
                <Button variant="secondary" type="button" onClick={() => navigate("/import-users", { state: withCurrentScope() })} className="flex-1">
                  Opret brugere fra fil
                </Button>
              </div>
            </div>
          </PageSection>

          {/* "Systemadministratorer" — its own pane, last on the page (see this component's own doc comment). grow={false}: only as tall as its own few rows, so the users pane above keeps all the remaining height. View-only apart from the viewer's own row. */}
          {showSysadms && (
            <PageSection grow={false} className="mt-4 gap-4">
              {/* Systemadministratorer card (same list layout): Navn, with "E-mail · Telefon" as a second line. "+" opens UserDetailsPage's create form in its "Opret systemadministrator" mode (router state createSysadm). Only the viewer's own row opens anything (their own profile); the others are plain rows. */}
              <ListCard
                title="Systemadministratorer"
                twoLine
                visibleRows={4}
                headerAction={<ListCardAddButton label="Opret systemadministrator" onClick={() => navigate("/user-details", { state: withCurrentScope({ createSysadm: true, returnTo: copyPageScope(location.state) }) })} />}
              >
                {sysadmsLoading && <ListCardMessage>Indlæser systemadministratorer…</ListCardMessage>}
                {!sysadmsLoading && sysadmsError && <ListCardMessage error>{sysadmsError}</ListCardMessage>}
                {!sysadmsLoading && !sysadmsError && sysadms.length === 0 && <ListCardMessage>Ingen systemadministratorer fundet.</ListCardMessage>}
                {!sysadmsLoading &&
                  !sysadmsError &&
                  sysadms.map((sysadm) => (
                    <ListCardRow
                      key={sysadm.user_id}
                      label={sysadm.full_name ?? "—"}
                      sublabel={`${sysadm.email ?? "—"} · ${sysadm.phone ?? "—"}`}
                      badges={sysadm.deleted_at ? <BlockedBadge /> : undefined}
                      onClick={sysadm.user_id === profile?.user_id ? () => navigate(`/user-details/${sysadm.user_id}`, { state: withCurrentScope({ returnTo: copyPageScope(location.state) }) }) : undefined}
                    />
                  ))}
              </ListCard>
            </PageSection>
          )}
    </PageShell>
  );
}
