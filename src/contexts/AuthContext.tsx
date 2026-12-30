// App-wide authentication/authorization context. Wraps Supabase Auth's
// session with the app's own `user_profiles` row (name/phone/department_id/
// role), which is the source of truth for role-based UI (admin vs. regular
// user) and department scoping (Afdeling) used throughout the app. Every
// page that needs to know "who is logged in" or "are they an admin" reads
// this via useAuth() rather than talking to Supabase directly.
//
// Department scope (since 2026-12-27, "simple department selection"): the
// department a page works in is that page's own choice, kept in its browser-
// history entry (see lib/pageScope.ts), never saved in the database. It
// defaults to the Hjemmeafdeling (a sysadm: Alle). afdelingId/costumerId/
// afdeling/costumerName/afdelingScopedToAllGrants below are derived from it
// on every render, so pages read them exactly as before.
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { isPasswordRecoveryCallback, supabase } from "../lib/supabase";
import { fetchAllPages } from "../lib/bookingWindows";
import { fetchSettingText } from "../lib/settings";
import { isSysadm } from "../lib/roles";
import { readPageScope, withPageScope, type PageScope } from "../lib/pageScope";
import { forgetAllDropInGuests } from "../lib/dropIn";

/** localStorage key for the idle-timeout tracker below — deliberately plain localStorage regardless of "remember me" (lib/supabase.ts's rememberAwareStorage), since it needs to survive a full browser/VS Code restart to catch "closed overnight" — a non-sensitive timestamp, not the session itself. Also written to (same key, same throttle, same event list, hand-copied since a static file can't import this constant) by each public/manualer/*.html's own inline script — without that, reading a manual (a real full-page navigation away from the React app, so nothing here runs while it's open) let this go stale and walked the user straight into an immediate forced idle-logout the moment they clicked "Tilbage til FLEETii" and this effect re-ran. */
const LAST_ACTIVITY_KEY = "fleetii_last_activity";
/** Used when neither user_settings nor department_settings has a "Session_timeout" row yet (see StandardSettings.tsx, which is where an admin/user actually sets this) — keep in sync with that component's own defaultValue. */
const DEFAULT_IDLE_TIMEOUT_MINUTES = 30;
/** How often the periodic idle check runs while a tab stays open and authenticated — only matters for that "left open" case; the "closed and reopened later" case is caught by an immediate check instead (see the effect below). */
const IDLE_CHECK_INTERVAL_MS = 30_000;
/** Caps how often a real user-activity event actually writes to localStorage — mousemove-style events can fire far more often than that's useful for a minutes-scale timeout. */
const ACTIVITY_WRITE_THROTTLE_MS = 30_000;

/** A row from the `user_profiles` table — the app's own user record, keyed by the Supabase auth.users id. */
export interface Profile {
  user_id: string;
  email: string | null;
  /** Company-wide "Bruger-ID" identifier (see user_profiles_add_user_ident.sql) — takes precedence over email for display wherever the app shows a user's identifier; null/empty falls back to email. */
  user_ident: string | null;
  full_name: string | null;
  phone: string | null;
  /** The user's HOME department (Hjemmeafdeling) — references departments.department_id (uuid), NOT a name. Only changed via create-user/update-user/bulk import. A sysadm has no home department (ignore this for them). Compare against afdelingId (the department the current PAGE works in) for everything scoping-related, not this. */
  department_id: string | null;
  /** References costumers.costumer_id (uuid, see supabase/applied/user_profiles_add_costumer_id.sql). Use costumerName (context value, below) for the display name. */
  costumer_id: string | null;
  role: string;
}

/** Raw shape of a user_profiles row as selected by loadProfile, with the department name (and, nested one level further, its costumer's name via departments.costumer_id) embedded via FKs (Supabase/PostgREST resolves both relations automatically) — single objects, not arrays, since both FKs are many-to-one. */
type ProfileRow = {
  user_id: string;
  email: string | null;
  user_ident: string | null;
  full_name: string | null;
  phone: string | null;
  department_id: string | null;
  costumer_id: string | null;
  role: string;
  departments: { name: string; costumers: { name: string; deactivated_at: string | null } | null } | null;
  /** Direct costumer_id embed (user_profiles_costumer_id_fkey), independent of the departments embed above — resolves the own costumer's name even if department_id is null. */
  costumers: { name: string } | null;
};

/** One department a page can work in — the options of the title-row Afdeling dropdown (PageHeaderView.tsx). For a sysadm, availableDepartments holds EVERY department platform-wide (see loadAvailableDepartments) and costumerName/costumerId are set, letting the header group/disambiguate same-named departments across costumers (name alone isn't a safe grouping key). */
export interface DepartmentOption {
  department_id: string;
  name: string;
  costumerName?: string | null;
  costumerId?: string | null;
}

/** Raw shape of a user_departments row as selected by loadAvailableDepartments, with the department's name embedded via FK. */
type UserDepartmentRow = {
  department_id: string;
  departments: { name: string } | null;
};

/** Raw shape of a departments row as selected by loadAvailableDepartments' sysadm branch, with its costumer's name (and id, for grouping) embedded via FK. */
type AllDepartmentsRow = {
  department_id: string;
  name: string;
  costumer_id: string | null;
  costumers: { name: string } | null;
};

/** Shape of the value exposed by useAuth(). */
interface AuthContextValue {
  session: Session | null;
  /** Extra user data (name, phone, department_id, role) synced from auth.users. */
  profile: Profile | null;
  /** NAME of the department the current page works in (afdelingId's name) — for display. Null for a sysadm on "Alle". Use afdelingId for comparisons. */
  afdeling: string | null;
  /** The department_id (uuid) the CURRENT PAGE works in: the page's own title-row choice (lib/pageScope.ts), otherwise the user's Hjemmeafdeling (profile.department_id). A sysadm: their chosen department, or null for "Alle". Compare this against other tables' department_id columns (bookings, settings), not afdeling. For the user's own Hjemmeafdeling use profile.department_id. */
  afdelingId: string | null;
  /** NAME of costumerId's costumer. Display-only, like afdeling. */
  costumerName: string | null;
  /** The costumer the current page works in: profile.costumer_id for every role but sysadm (their Kunde is fixed); a sysadm's own page choice (null = "Alle"). */
  costumerId: string | null;
  /** The departments this user may work in: the Hjemmeafdeling plus every user_departments grant (a sysadm: every department). The title-row Afdeling dropdown offers these. Empty until loaded. */
  availableDepartments: DepartmentOption[];
  /** Sets the CURRENT PAGE's department (afdelingId) in place — stored in this page's history entry only (lib/pageScope.ts), nothing is saved. A sysadm may pass null ("Alle") or null + costumerId ("just this Kunde"); for every other role null means the home department. Always resolves to null (no error); kept async so existing callers read unchanged. */
  switchDepartment: (departmentId: string | null, costumerId?: string | null) => Promise<string | null>;
  /** The history state to pass to navigate() to open ANOTHER page already working in the given department/costumer Used by hooks/useOpenInScope.ts. */
  scopeNavigationState: (departmentId: string | null, costumerId?: string | null) => Record<string, unknown>;
  /** A page's own router state plus the CURRENT page's department, for the next step of a flow (e.g. navigate("/available", { state: withCurrentScope({...}) })). */
  withCurrentScope: (state?: unknown) => Record<string, unknown>;
  /** Non-sysadm ONLY: true when the current page shows "Alle mine afdelinger" (every department in availableDepartments). Pages check this ALONGSIDE afdelingId. Always false for a sysadm, whose "Alle" is afdelingId === null. */
  afdelingScopedToAllGrants: boolean;
  /** Sets afdelingScopedToAllGrants for the current page (the title-row dropdown's "Alle mine afdelinger"); false goes back to afdelingId. */
  setAfdelingScopedToAllGrants: (value: boolean) => void;
  /** true once a valid auth session exists */
  isFullyAuthenticated: boolean;
  /** True if this account was created with the shared default password and hasn't set a real one yet (see create-user.mts/SetPasswordPage.tsx). ProtectedRoute forces such a session to /set-password before anything else. */
  mustChangePassword: boolean;
  /** True once Supabase has fired a PASSWORD_RECOVERY auth event — i.e. the current session came from clicking a "reset password" email link (LoginPage.tsx's resetPasswordForEmail), not a normal sign-in. Supabase auto-signs the user in the moment that link's tokens land in the URL, WITHOUT changing the password — without this flag, ProtectedRoute would just let a password-reset click log someone in with their old password unchanged, defeating the whole point. Cleared via clearPasswordRecovery() once SetPasswordPage.tsx has handled it. */
  isPasswordRecovery: boolean;
  /** Clears isPasswordRecovery — call after SetPasswordPage.tsx successfully sets a new password for a recovery session, before navigating away, so ProtectedRoute stops redirecting back to /set-password. */
  clearPasswordRecovery: () => void;
  /** Set when a profile load discovers the logged-in user's costumer has been deactivated ("Deaktiver kunde", see CostumerDetailsPage.tsx/costumers_add_deactivated_at.sql) — the session is force-signed-out the moment this is detected (initial load, auth-state change, or a background token refresh), and this message is left behind for LoginPage.tsx to display since the sign-out itself already happened by the time it's read. Danish, user-facing. Null otherwise. */
  deactivationMessage: string | null;
  /** Clears deactivationMessage — call after LoginPage.tsx has displayed it, so it doesn't reappear on a later, legitimate login. */
  clearDeactivationMessage: () => void;
  /** Set when the idle-timeout tracker (see the effect below) force-signs-out a session that's had no mouse/keyboard/touch/scroll activity for longer than the effective "Session_timeout" setting (StandardSettings.tsx — user_settings override, else department_settings, else DEFAULT_IDLE_TIMEOUT_MINUTES). Same "sign-out already happened, message left behind for LoginPage.tsx" pattern as deactivationMessage. Danish, user-facing. Null otherwise. */
  idleTimeoutMessage: string | null;
  /** Clears idleTimeoutMessage — call after LoginPage.tsx has displayed it, so it doesn't reappear on a later, legitimate login. */
  clearIdleTimeoutMessage: () => void;
  /** True until the first auth state (supabase-js's INITIAL_SESSION on mount) has actually been applied, AND while either forced-sign-out path below (idle timeout, deactivated costumer) has an in-flight supabase.auth.signOut() call — supabase-js serializes every auth call behind one internal lock, so a signInWithPassword() fired while an unrelated signOut() is still resolving would silently queue behind it and can surface as a spurious "wrong credentials" failure. LoginPage.tsx disables its submit button on this (and RootRoute keeps showing LoginPage instead of navigating away), which is what actually closes that race rather than just documenting it. */
  loading: boolean;
  signOut: () => Promise<void>;
  /** Refreshes the session and applies it to session/profile state directly (awaited), so it's safe to navigate immediately after — see the implementation's comment for why this exists instead of just calling supabase.auth.refreshSession(). */
  refreshProfile: () => Promise<void>;
}

/** Re-exported from lib/roles.ts (moved there 2026-12-18 so PageHeaderView can use it without loading this module, which pulls in the Supabase client). Existing `import { formatRoleLabel } from "../contexts/AuthContext"` call sites keep working. */
export { formatRoleLabel } from "../lib/roles";

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/** Standalone (usable outside the provider) check for whether the given user's costumer is currently deactivated — LoginPage.tsx calls this right after signInWithPassword, since waiting on the provider's own async onAuthStateChange-driven profile load would race against LoginPage's post-login navigation. Always returns null for role "sysadm" — costumers_add_deactivated_at.sql deliberately leaves is_sysadm() unaffected by deactivation so a sysadm can keep managing a deactivated costumer's data (to reactivate or purge it); this client-side check must mirror that exemption, or a sysadm account that happens to have a department_id/costumer_id under a deactivated costumer would get locked out entirely. Returns null (and logs) on any Supabase error, treated as "not deactivated" so a transient DB hiccup doesn't block a legitimate login. */
export async function fetchCostumerDeactivatedAt(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("user_profiles")
    .select("role, departments!user_profiles_department_id_fkey(costumers(deactivated_at))")
    .eq("user_id", userId)
    .maybeSingle<{ role: string; departments: { costumers: { deactivated_at: string | null } | null } | null }>();
  if (error) {
    console.error("[AuthContext] fetchCostumerDeactivatedAt failed:", error);
    return null;
  }
  if (isSysadm(data?.role)) return null;
  return data?.departments?.costumers?.deactivated_at ?? null;
}

/**
 * Provides the current Supabase session and matching `user_profiles` row to the
 * whole app. Mount once near the root (see App.tsx) — everything under it
 * can call useAuth() to read session/profile/afdeling/role state.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  /** Name of the user's Hjemmeafdeling (profile.department_id) — the fallback for afdeling below until availableDepartments has loaded. */
  const [homeAfdeling, setHomeAfdeling] = useState<string | null>(null);
  /** Name of the user's own costumer (profile.costumer_id) — costumerName for every role but sysadm. */
  const [ownCostumerName, setOwnCostumerName] = useState<string | null>(null);
  const [availableDepartments, setAvailableDepartments] = useState<DepartmentOption[]>([]);
  /** Whether availableDepartments holds a real, successfully loaded list for the current user. A user without grants has an EMPTY loaded list, so its length can't tell "loaded" from "not yet" (code review 2026-12-27, L6). */
  const [departmentsLoaded, setDepartmentsLoaded] = useState(false);
  const [isFullyAuthenticated, setIsFullyAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  // Seeded from the URL itself (see supabase.ts's comment) rather than
  // starting false and waiting for supabase-js's PASSWORD_RECOVERY event,
  // which is too late to rely on — that event has already fired (and been
  // missed) by the time this provider's effect below subscribes to it.
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(isPasswordRecoveryCallback);
  const [deactivationMessage, setDeactivationMessage] = useState<string | null>(null);
  const [idleTimeoutMessage, setIdleTimeoutMessage] = useState<string | null>(null);

  /** True for the AuthProvider's actual mount lifetime (only flips false on real unmount, near the app root — practically never). Distinct from the idle-timeout effect's own per-run `cancelled` local below: forceSignOutForIdle's setIsFullyAuthenticated(false) call causes THAT effect to tear itself down and re-run (isFullyAuthenticated is one of its deps), which would set its `cancelled` local to true before its own in-flight signOut() resolves — silently swallowing the setLoading(false) that's supposed to clear the blank-logo loading screen, leaving it stuck forever until a manual refresh. This ref sidesteps that self-cancellation by tracking real unmount instead of "this particular effect run got superseded." */
  const isMountedRef = useRef(true);
  useEffect(() => {
    // Set back to true here, not only as the initial value: React StrictMode
    // (dev only) mounts, unmounts and re-mounts every effect once, and the
    // ref then stayed false, so an idle logout on localhost never cleared
    // `loading` and the logo screen stayed until a refresh (2026-12-30).
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  /** How long to wait before loadProfile's single retry below — long enough to clear a transient supabase-js auth-lock/token hiccup, short enough not to noticeably delay a real sign-in. */
  const PROFILE_LOAD_RETRY_DELAY_MS = 400;

  /** Fetches the `user_profiles` row for the given auth user id, embedding the department's name (and, nested one level further, its costumer's name/deactivated_at) via FKs in the same query (one round-trip instead of separate departments/costumers lookups). Retries once (after PROFILE_LOAD_RETRY_DELAY_MS) if the query itself errors — this was reported as a sysadm occasionally landing on "/booking" with the Forbidden notice right after a fresh sign-in: the session was valid (isFullyAuthenticated=true) but a transient query error here made profile come back null, and isAnyAdmin(null) routes as a non-admin. Retrying immediately fixed it every time, consistent with a transient hiccup rather than a real permissions problem, so one retry is attempted before genuinely giving up. Only retries on a query error, not on a legitimately-missing row (data null, no error) — that case retrying wouldn't fix. Returns nulls (and logs) if the retry also fails/errors, so a real DB outage still degrades to "no profile" rather than throwing. */
  const loadProfile = async (
    userId: string,
  ): Promise<{
    profile: Profile | null;
    afdeling: string | null;
    costumerName: string | null;
    costumerDeactivatedAt: string | null;
    /** True when the query itself failed (twice), as opposed to "no such row" — the caller then keeps an already-loaded profile instead of wiping it. */
    failed: boolean;
  }> => {
    const selectProfileRow = () =>
      supabase
        .from("user_profiles")
        // Explicit !user_profiles_department_id_fkey disambiguates the embed:
        // since user_departments_table.sql, PostgREST also sees an implicit
        // many-to-many user_profiles<->departments relationship via
        // user_departments, so a bare "departments(...)" is now ambiguous
        // (PGRST201) and fails outright — this pins it to the direct FK.
        .select(
          "user_id, email, user_ident, full_name, phone, department_id, costumer_id, role, departments!user_profiles_department_id_fkey(name, costumers(name, deactivated_at)), costumers!user_profiles_costumer_id_fkey(name)",
        )
        .eq("user_id", userId)
        .maybeSingle<ProfileRow>();

    let { data, error } = await selectProfileRow();
    if (error) {
      console.error("[AuthContext] user_profiles select failed, retrying once:", error);
      await new Promise((resolve) => setTimeout(resolve, PROFILE_LOAD_RETRY_DELAY_MS));
      ({ data, error } = await selectProfileRow());
    }
    if (error) {
      console.error("[AuthContext] user_profiles select failed again on retry:", error);
      return { profile: null, afdeling: null, costumerName: null, costumerDeactivatedAt: null, failed: true };
    }
    if (!data) {
      return { profile: null, afdeling: null, costumerName: null, costumerDeactivatedAt: null, failed: false };
    }
    const { departments, costumers, ...profileFields } = data;
    return {
      profile: profileFields,
      // The Hjemmeafdeling's name (the page-scope fallback, see homeAfdeling).
      afdeling: departments?.name ?? null,
      // Via the home department, else the direct costumer_id embed.
      costumerName: departments?.costumers?.name ?? costumers?.name ?? null,
      // "sysadm" is exempt from the deactivation lockout, mirroring
      // is_sysadm() being left untouched by costumers_add_
      // deactivated_at.sql — see fetchCostumerDeactivatedAt's doc comment
      // for why.
      costumerDeactivatedAt: isSysadm(profileFields.role) ? null : (departments?.costumers?.deactivated_at ?? null),
      failed: false,
    };
  };

  /** Fetches the departments the given user has been granted (user_departments; the home department is added in myDepartments below). A sysadm has no personal grants (platform-wide role) — for them this returns EVERY department platform-wide instead, each carrying its own costumer's id/name (the title-row Kunde/Afdeling dropdowns group by these). Returns null (and logs) on any Supabase error, so the caller can keep an already-loaded list instead of wiping it (see applyAuthState). */
  const loadAvailableDepartments = async (userId: string, role: string | null): Promise<DepartmentOption[] | null> => {
    if (isSysadm(role)) {
      // Paged: every department platform-wide can pass PostgREST's 1000-row
      // cap (code review 2026-12-27, L2).
      let data: AllDepartmentsRow[];
      try {
        data = await fetchAllPages((from, to) =>
          supabase
            .from("departments")
            .select("department_id, name, costumer_id, costumers(name)")
            .order("name", { ascending: true })
            .order("department_id", { ascending: true })
            .range(from, to)
            .returns<AllDepartmentsRow[]>(),
        );
      } catch (error) {
        console.error("[AuthContext] departments select failed:", error);
        return null;
      }
      return data.map((row) => ({
        department_id: row.department_id,
        name: row.name,
        costumerName: row.costumers?.name ?? null,
        costumerId: row.costumer_id,
      }));
    }

    const { data, error } = await supabase
      .from("user_departments")
      .select("department_id, departments(name)")
      .eq("user_id", userId)
      .returns<UserDepartmentRow[]>();
    if (error) {
      console.error("[AuthContext] user_departments select failed:", error);
      return null;
    }
    return (data ?? [])
      .filter((row) => row.departments !== null)
      .map((row) => ({ department_id: row.department_id, name: row.departments!.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  };

  useEffect(() => {
    let mounted = true;
    // Bumped every time a new auth event starts. An in-flight profile load
    // only applies its result if it's still the most recently started
    // request when it resolves — otherwise a slower, now-stale load (e.g.
    // from a sign-out that's since been superseded by a sign-in) could
    // resolve after and overwrite the newer, correct session/profile.
    let latestRequestId = 0;
    // The user whose profile/departments are currently applied to state.
    // Lets a reload for the SAME user (auth-js re-sends SIGNED_IN every time
    // the tab becomes visible, and TOKEN_REFRESHED about once an hour) keep
    // what it already has when the reload fails, instead of wiping the
    // profile — that wipe showed an admin "Du har ikke tilladelse" after a
    // network hiccup on reopening the app (code review 2026-12-27, H8).
    let appliedUserId: string | null = null;
    // The user of the most recent auth EVENT, set synchronously in the
    // listener (appliedUserId lags behind while a load is in flight). Used to
    // tell a genuine new sign-in from auth-js's focus-time SIGNED_IN.
    let eventUserId: string | null = null;
    // `loading` is cleared once, by the first auth state actually applied —
    // not by whichever request happens to finish first (that one may be
    // superseded and apply nothing, which used to leave a window with
    // loading=false and no session: a page refresh then bounced to "/").
    let initialApplied = false;
    const finishInitialLoad = () => {
      if (initialApplied) return;
      initialApplied = true;
      setLoading(false);
    };

    // Profile is loaded before isFullyAuthenticated flips to true (and both
    // updates land in the same tick) so route decisions that depend on the
    // user's role never fire on a stale/empty profile — otherwise the app
    // briefly redirects everyone to the default route before correcting
    // itself once the role-based redirect resolves.
    const applyAuthState = async (newSession: Session | null, requestId: number) => {
      if (!newSession) {
        if (!mounted || requestId !== latestRequestId) return;
        appliedUserId = null;
        setSession(null);
        setProfile(null);
        setHomeAfdeling(null);
        setOwnCostumerName(null);
        setAvailableDepartments([]);
        setDepartmentsLoaded(false);
        setIsFullyAuthenticated(false);
        finishInitialLoad();
        return;
      }

      const sameUser = newSession.user.id === appliedUserId;
      const next = await loadProfile(newSession.user.id);
      if (next.costumerDeactivatedAt) {
        // Caught here rather than only at LoginPage's sign-in check so a
        // costumer deactivated mid-session (an already-open tab, or the
        // background token refresh supabase-js runs periodically) also gets
        // force-signed-out, not just blocked at the next fresh login.
        if (!mounted || requestId !== latestRequestId) return;
        appliedUserId = null;
        setSession(null);
        setProfile(null);
        setHomeAfdeling(null);
        setOwnCostumerName(null);
        setAvailableDepartments([]);
        setDepartmentsLoaded(false);
        setIsFullyAuthenticated(false);
        setDeactivationMessage("Din virksomheds adgang er blokeret. Kontakt FLEETii for detaljer.");
        // Same reasoning as forceSignOutForIdle's own removeItem (idle-timeout
        // effect below) — a reactivated costumer's next login shouldn't
        // inherit a now-stale activity timestamp from before this forced
        // sign-out.
        try {
          localStorage.removeItem(LAST_ACTIVITY_KEY);
        } catch (_) {
          /* ignore storage errors */
        }
        // `loading` gates LoginPage's submit button (and keeps RootRoute
        // showing LoginPage) for as long as this signOut() is actually in
        // flight — see `loading`'s own doc comment above for why an
        // unawaited call here would otherwise race a retried sign-in. Set
        // before marking the initial load done, so it stays true throughout.
        initialApplied = true;
        setLoading(true);
        supabase.auth.signOut({ scope: "local" }).finally(() => {
          if (mounted) setLoading(false);
        });
        return;
      }

      // Same user, and the profile reload failed: keep everything already
      // loaded and just take the fresh session (its new access token).
      if (sameUser && next.failed) {
        if (!mounted || requestId !== latestRequestId) return;
        setSession(newSession);
        return;
      }

      const departments = await loadAvailableDepartments(newSession.user.id, next.profile?.role ?? null);
      if (!mounted || requestId !== latestRequestId) return;
      appliedUserId = newSession.user.id;
      setSession(newSession);
      setProfile(next.profile);
      setHomeAfdeling(next.afdeling);
      setOwnCostumerName(next.costumerName);
      // A failed departments reload for the same user keeps the old list.
      if (departments !== null || !sameUser) {
        setAvailableDepartments(departments ?? []);
        setDepartmentsLoaded(departments !== null);
      }
      setIsFullyAuthenticated(true);
      finishInitialLoad();
    };

    // No separate getSession() call: supabase-js fires INITIAL_SESSION on
    // subscribe with the stored session (or null), which is the initial
    // load. Running both raced each other (see finishInitialLoad).
    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      // Secondary signal only — isPasswordRecoveryCallback (the useState
      // initializer above) is the one this app actually relies on, since
      // this event is usually already missed by the time this listener
      // subscribes. Kept as a backup for the rare case a recovery session
      // gets established later in the tab's lifetime instead of on load.
      if (event === "PASSWORD_RECOVERY") {
        setIsPasswordRecovery(true);
      }
      // Any sign-out (Log ud, idle timeout, deactivation, another tab):
      // forget every drop-in guest held in memory (code review M22).
      if (!newSession) forgetAllDropInGuests();
      const previousEventUserId = eventUserId;
      eventUserId = newSession?.user.id ?? null;
      if (event === "SIGNED_IN" && newSession && newSession.user.id !== previousEventUserId) {
        // Reset the idle-activity clock on a genuine new sign-in only — a
        // user who was not signed in a moment ago. auth-js also sends
        // SIGNED_IN for the SAME user every time the tab becomes visible;
        // resetting on those let a suspended iPhone app skip the idle
        // logout entirely (code review 2026-12-27, H8). INITIAL_SESSION (a
        // session resumed from storage on page load) never resets it either,
        // so the idle-timeout effect's immediate check can catch "closed
        // overnight". Without the reset on a real sign-in, that same check
        // could compare "now" against a LAST_ACTIVITY_KEY timestamp left over
        // from however this browser's previous session ended (closed without
        // a clean sign-out, crashed, token simply expired) and force a brand
        // new, valid login straight back out — reported as a blank spinner
        // flashing right after logging in, then bouncing back to "/" with the
        // idle-timeout message.
        try {
          localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
        } catch (_) {
          /* ignore storage errors */
        }
      }
      const requestId = ++latestRequestId;
      void applyAuthState(newSession, requestId);
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  /**
   * Idle-timeout tracker: force-signs-out a session with no mouse/keyboard/
   * touch/scroll activity for longer than the effective "Session_timeout"
   * setting (user_settings override, else department_settings, else
   * DEFAULT_IDLE_TIMEOUT_MINUTES — see StandardSettings.tsx for where an
   * admin/user actually sets this). Re-runs whenever the effective scope
   * (user/department) changes, so switching department picks up that
   * department's own timeout rather than the previous one.
   *
   * Two distinct checks, for two distinct scenarios:
   * - An IMMEDIATE check against the last-activity timestamp already
   *   persisted in localStorage, the moment this effect runs. This is what
   *   actually catches "closed the browser/VS Code overnight, reopened it
   *   the next morning" — nothing was running while it was closed, so a
   *   live timer alone could never have caught that; only comparing against
   *   a value that survived the closure can.
   * - A periodic setInterval check, for a tab that stays open and
   *   authenticated but genuinely idle (no interaction) for longer than the
   *   timeout — the immediate check alone wouldn't catch that case, since
   *   nothing re-triggers this effect while just sitting idle.
   *
   * The activity timestamp is deliberately plain localStorage regardless of
   * "remember me" (see LAST_ACTIVITY_KEY) — it needs to survive a full
   * restart to make the first check above possible at all.
   */
  useEffect(() => {
    if (!isFullyAuthenticated) return;

    let cancelled = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let lastWrite = 0;
    const activityEvents: (keyof WindowEventMap)[] = ["mousedown", "keydown", "scroll", "touchstart"];

    const readLastActivity = (): number => {
      try {
        const raw = localStorage.getItem(LAST_ACTIVITY_KEY);
        return raw ? Number(raw) : Date.now();
      } catch (_) {
        return Date.now();
      }
    };

    const recordActivity = () => {
      const now = Date.now();
      if (now - lastWrite < ACTIVITY_WRITE_THROTTLE_MS) return;
      lastWrite = now;
      try {
        localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
      } catch (_) {
        /* ignore storage errors */
      }
    };

    const forceSignOutForIdle = () => {
      forgetAllDropInGuests();
      setSession(null);
      setProfile(null);
      setHomeAfdeling(null);
      setOwnCostumerName(null);
      setAvailableDepartments([]);
      setDepartmentsLoaded(false);
      setIsFullyAuthenticated(false);
      setIdleTimeoutMessage("Du er blevet logget ud pga. længere tids inaktivitet. Log venligst ind igen.");
      // Cleared, not just left stale: without this, the very next login
      // re-runs this effect, readLastActivity() still returns this same
      // long-past timestamp (nothing else writes to it before this check
      // runs), and the immediate staleness check below fires again straight
      // away — signing the freshly-authenticated session back out with the
      // same message before the user gets a chance to do anything.
      try {
        localStorage.removeItem(LAST_ACTIVITY_KEY);
      } catch (_) {
        /* ignore storage errors */
      }
      // `loading` gates LoginPage's submit button (and keeps RootRoute
      // showing LoginPage) for as long as this signOut() is actually in
      // flight — see `loading`'s own doc comment above. Without this, a user
      // who sees the idle-timeout message and immediately retypes their
      // password can fire signInWithPassword() while this signOut() still
      // holds supabase-js's internal auth lock; it silently queues behind
      // it and can surface as a spurious "wrong credentials" failure on the
      // first attempt, succeeding on an identical second one once the lock
      // has cleared — this was reported as "logging in again right after an
      // idle-timeout sometimes fails once, then works."
      setLoading(true);
      // Deliberately isMountedRef, NOT the `cancelled` local this effect's
      // own cleanup sets — see isMountedRef's doc comment for why using
      // `cancelled` here silently stuck ProtectedRoute's blank-logo loading
      // screen forever (only a manual refresh recovered).
      // scope "local": only THIS device is signed out. The default ("global")
      // revoked every refresh token of the user, so an idle PC logged their
      // phone out too.
      supabase.auth.signOut({ scope: "local" }).finally(() => {
        if (isMountedRef.current) setLoading(false);
      });
    };

    void (async () => {
      const raw = await fetchSettingText("Session_timeout", profile?.user_id, profile?.department_id);
      if (cancelled) return;
      const parsedMinutes = raw ? Number.parseInt(raw, 10) : NaN;
      const timeoutMs =
        (Number.isFinite(parsedMinutes) && parsedMinutes > 0 ? parsedMinutes : DEFAULT_IDLE_TIMEOUT_MINUTES) * 60_000;

      if (Date.now() - readLastActivity() >= timeoutMs) {
        forceSignOutForIdle();
        return;
      }

      // Becoming authenticated (or this check running at all) counts as
      // activity — write immediately rather than waiting out the throttle
      // window, so a freshly-loaded session doesn't look stale on the very
      // next check.
      lastWrite = 0;
      recordActivity();

      // Capture phase (code review 2026-12-27, L22): "scroll" doesn't bubble,
      // so scrolling a list inside its own card never reached a window
      // listener and didn't count as activity. Capturing sees it.
      activityEvents.forEach((event) => window.addEventListener(event, recordActivity, { passive: true, capture: true }));
      intervalId = setInterval(() => {
        if (Date.now() - readLastActivity() >= timeoutMs) {
          forceSignOutForIdle();
        }
      }, IDLE_CHECK_INTERVAL_MS);
    })();

    return () => {
      cancelled = true;
      if (intervalId) clearInterval(intervalId);
      activityEvents.forEach((event) => window.removeEventListener(event, recordActivity, { capture: true }));
    };
    // recordActivity/forceSignOutForIdle/etc. are re-created each run
    // deliberately (they close over profile/afdelingId-derived values) —
    // only the scope identifiers below should actually restart this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFullyAuthenticated, profile?.user_id, profile?.department_id]);

  /** Signs the user out of Supabase on this device only (scope "local" — logging out of the PC shouldn't end the phone's session) and immediately clears local session/profile state (rather than waiting for the onAuthStateChange callback), so the UI reacts instantly. */
  const signOut = async () => {
    forgetAllDropInGuests();
    await supabase.auth.signOut({ scope: "local" });
    // Same reasoning as forceSignOutForIdle's own removeItem: leaving this
    // stale would make the idle-timeout effect's immediate check misfire on
    // the very next login.
    try {
      localStorage.removeItem(LAST_ACTIVITY_KEY);
    } catch (_) {
      /* ignore storage errors */
    }
    setSession(null);
    setProfile(null);
    setHomeAfdeling(null);
    setOwnCostumerName(null);
    setAvailableDepartments([]);
    setDepartmentsLoaded(false);
    setIsFullyAuthenticated(false);
    setIsPasswordRecovery(false);
  };

  /**
   * Refreshes the Supabase session (to pick up server-side auth changes —
   * e.g. app_metadata.must_change_password cleared by
   * complete-password-change.mts, which a plain supabase.auth.refreshSession()
   * call doesn't reflect anywhere by itself) and applies the result to
   * session/profile state directly, awaited, before returning. Callers that
   * navigate right after a server-side auth change (SetPasswordPage.tsx)
   * MUST await this rather than calling supabase.auth.refreshSession()
   * themselves and navigating immediately after — that raced against this
   * same update happening asynchronously via the onAuthStateChange listener
   * below, so ProtectedRoute's mustChangePassword check could still see the
   * stale value and redirect straight back to /set-password.
   */
  const refreshProfile = async () => {
    const { data } = await supabase.auth.refreshSession();
    const next = data.session
      ? await loadProfile(data.session.user.id)
      : { profile: null, afdeling: null, costumerName: null, costumerDeactivatedAt: null, failed: false };
    // A failed reload keeps the profile/departments already loaded (same
    // reasoning as applyAuthState), and only takes the fresh session.
    if (next.failed) {
      setSession(data.session);
      return;
    }
    const departments = data.session ? await loadAvailableDepartments(data.session.user.id, next.profile?.role ?? null) : [];
    setSession(data.session);
    setProfile(next.profile);
    setHomeAfdeling(next.afdeling);
    setOwnCostumerName(next.costumerName);
    if (departments !== null) {
      setAvailableDepartments(departments);
      setDepartmentsLoaded(true);
    }
    setIsFullyAuthenticated(Boolean(data.session));
  };

  // ---- Page department scope (lib/pageScope.ts) ------------------------
  const location = useLocation();
  const navigate = useNavigate();
  const sysadm = isSysadm(profile?.role);
  const homeDepartmentId = sysadm ? null : (profile?.department_id ?? null);

  /** The departments this user may work in: the Hjemmeafdeling plus every grant (a sysadm: every department, as loaded). The home department is added here because a user_departments grant for it isn't guaranteed. */
  const myDepartments = useMemo<DepartmentOption[]>(() => {
    if (sysadm || !homeDepartmentId || availableDepartments.some((d) => d.department_id === homeDepartmentId)) {
      return availableDepartments;
    }
    return [...availableDepartments, { department_id: homeDepartmentId, name: homeAfdeling ?? "Hjemmeafdeling" }].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, [sysadm, homeDepartmentId, homeAfdeling, availableDepartments]);

  const pageScope = readPageScope(location.state);

  /** The page's chosen department, if it's still one this user may use. A sysadm's choice is trusted as is (they may use every department, and their list may not have loaded yet on a refresh); for anyone else a stale choice (a revoked grant, or another user's history entry after a re-login) falls back to the home department once the list has loaded. */
  const chosenDepartmentId = (() => {
    const id = pageScope?.departmentId ?? null;
    if (!id || sysadm) return id;
    if (id === homeDepartmentId) return id;
    if (departmentsLoaded && !myDepartments.some((d) => d.department_id === id)) return null;
    return id;
  })();

  const afdelingId = sysadm ? chosenDepartmentId : (chosenDepartmentId ?? homeDepartmentId);
  const afdelingScopedToAllGrants = !sysadm && Boolean(pageScope?.allGrants) && myDepartments.length > 1;
  const chosenDepartment = afdelingId ? myDepartments.find((d) => d.department_id === afdelingId) : undefined;
  const costumerId = sysadm ? (chosenDepartment?.costumerId ?? pageScope?.costumerId ?? null) : (profile?.costumer_id ?? null);
  const afdeling = afdelingId ? (chosenDepartment?.name ?? (afdelingId === homeDepartmentId ? homeAfdeling : null)) : null;
  const costumerName = sysadm
    ? costumerId
      ? (myDepartments.find((d) => d.costumerId === costumerId)?.costumerName ?? null)
      : null
    : ownCostumerName;

  /** Everything the scope functions below need from THIS render. They read it through this ref so they can keep one identity for the provider's lifetime: pages call them from effects, and a new function every render would re-run (and, as replacePageScope navigates, loop) such an effect. */
  const scopeInputsRef = useRef({ location, navigate, sysadm, myDepartments, afdelingId, costumerId });
  scopeInputsRef.current = { location, navigate, sysadm, myDepartments, afdelingId, costumerId };

  /** Builds the stored scope for (departmentId, costumerId): a department always carries its own costumer (sysadm), so the Kunde shown stays right even before the list has loaded on the next page. */
  const buildScope = (departmentId: string | null, givenCostumerId?: string | null): PageScope => {
    const { sysadm: isSys, myDepartments: departments } = scopeInputsRef.current;
    return {
      departmentId,
      costumerId: isSys
        ? departmentId
          ? (departments.find((d) => d.department_id === departmentId)?.costumerId ?? null)
          : (givenCostumerId ?? null)
        : null,
      allGrants: false,
    };
  };

  /** Replaces the current history entry's state with `scope`, keeping the page's own router-state fields (e.g. ReservationPage's formSnapshot) and the URL as they are. */
  const replacePageScope = (scope: PageScope) => {
    const { location: loc, navigate: nav } = scopeInputsRef.current;
    nav({ pathname: loc.pathname, search: loc.search, hash: loc.hash }, { replace: true, state: withPageScope(loc.state, scope) });
  };

  const scopeFunctions = useMemo(
    () => ({
      switchDepartment: async (departmentId: string | null, givenCostumerId?: string | null): Promise<string | null> => {
        replacePageScope(buildScope(departmentId, givenCostumerId));
        return null;
      },
      scopeNavigationState: (departmentId: string | null, givenCostumerId?: string | null) =>
        withPageScope(null, buildScope(departmentId, givenCostumerId)),
      /** `state` (a page's own router state, optional) plus the CURRENT page's department, for the next step of a flow (Opret reservation → Ledige → Bekræft, Køretøjer → Opret køretøj …). "Alle mine afdelinger" isn't carried: the next page gets afdelingId (the home department). */
      withCurrentScope: (state?: unknown) => {
        const { sysadm: isSys, afdelingId: dept, costumerId: cost } = scopeInputsRef.current;
        return withPageScope(state ?? null, { departmentId: dept, costumerId: isSys ? cost : null, allGrants: false });
      },
      setAfdelingScopedToAllGrants: (value: boolean) => {
        replacePageScope({ departmentId: value ? null : scopeInputsRef.current.afdelingId, costumerId: null, allGrants: value });
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads everything through scopeInputsRef
    [],
  );
  const { switchDepartment, scopeNavigationState, withCurrentScope, setAfdelingScopedToAllGrants } = scopeFunctions;

  // Stable wrappers for the two actions (code review 2026-12-27, L15): the
  // functions themselves are re-created on every render, so the context
  // value below reaches them through a ref instead of listing them as deps.
  const actionsRef = useRef({ signOut, refreshProfile });
  actionsRef.current = { signOut, refreshProfile };
  const stableActions = useMemo(
    () => ({
      signOut: () => actionsRef.current.signOut(),
      refreshProfile: () => actionsRef.current.refreshProfile(),
      clearPasswordRecovery: () => setIsPasswordRecovery(false),
      clearDeactivationMessage: () => setDeactivationMessage(null),
      clearIdleTimeoutMessage: () => setIdleTimeoutMessage(null),
    }),
    [],
  );

  const mustChangePassword = session?.user.app_metadata?.must_change_password === true;

  /**
   * The context value, memoized (code review 2026-12-27, L15): the provider
   * re-renders on every route change (useLocation above), and a fresh object
   * each time re-rendered every useAuth() consumer in the app with it.
   */
  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      profile,
      afdeling,
      afdelingId,
      costumerName,
      costumerId,
      availableDepartments: myDepartments,
      switchDepartment,
      scopeNavigationState,
      withCurrentScope,
      afdelingScopedToAllGrants,
      setAfdelingScopedToAllGrants,
      isFullyAuthenticated,
      mustChangePassword,
      isPasswordRecovery,
      deactivationMessage,
      idleTimeoutMessage,
      loading,
      ...stableActions,
    }),
    [
      session,
      profile,
      afdeling,
      afdelingId,
      costumerName,
      costumerId,
      myDepartments,
      switchDepartment,
      scopeNavigationState,
      withCurrentScope,
      afdelingScopedToAllGrants,
      setAfdelingScopedToAllGrants,
      isFullyAuthenticated,
      mustChangePassword,
      isPasswordRecovery,
      deactivationMessage,
      idleTimeoutMessage,
      loading,
      stableActions,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

/** Reads the current auth session/profile/role state. Must be called from a component under <AuthProvider> (i.e. anywhere in this app) — throws otherwise. */
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth skal bruges inden i en AuthProvider");
  return ctx;
}
