import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/Button";
import { PageLoading } from "../components/PageLoading";
import { PageShell } from "../components/PageShell";
import { SheetPanel } from "../components/SheetPanel";
import { TileCard, StackedField } from "../components/TileCard";
import { ActionCard } from "../components/ActionCard";
import { BriefcaseIcon, CarIcon, UsersIcon } from "../components/LineIcons";
import { STACKED_INPUT_CLASS } from "../lib/formStyles";
import { InlinePopup } from "../components/InlinePopup";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CountBadge } from "../components/CountBadge";
import { EyeGlyph } from "../components/EyeGlyph";
import { ClickOutsideOverlay } from "../components/ClickOutsideOverlay";
import { supabase } from "../lib/supabase";
import { friendlyCostumerError } from "../lib/costumerErrors";
import { normalizeNumberSpacing } from "../lib/textNormalization";
import { useTimedFlag } from "../hooks/useTimedFlag";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useScopeSwitchGroup } from "../hooks/useScopeSwitchGroup";
import { useCostumerQuickJumpOptions } from "../hooks/useCostumerQuickJumpOptions";
import { callFunction } from "../lib/callFunction";
import { pageTitle } from "../lib/pageTitle";

/** The costumer row, as passed in via router state from CostumerAdministrationPage. The address is three separate lines (street+number, postal code+city, country) rather than one free-text field — see supabase/applied/costumers_split_address_into_three_fields.sql. */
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
  /** Generated column (twohire_client_id/twohire_client_secret both set — see supabase/applied/costumers_add_has_twohire_credentials.sql). Never exposes the raw credential values, only whether they're both present — drives the view-mode "2hire:" summary row. */
  has_twohire_credentials: boolean | null;
  /** Presence-only companion for the SECRET (see supabase/applied/costumers_add_has_twohire_client_id_and_secret.sql) — the raw value itself stays SELECT-revoked (it's the actual credential), so this is all the edit form's own row can show: whether one is set, never what it is. */
  has_twohire_client_secret: boolean | null;
};

/** One bordered value tile (the /vehicle-details tile look, without an icon): a small grey label over the value; a long value is cut with "…". */
function InfoTile({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`${className} flex min-w-0 flex-col rounded-xl border border-brand-100 px-[14px] py-3`}>
      <span className="truncate text-xs text-brand-500">{label}</span>
      <span className="truncate text-sm font-semibold text-brand-900">{children}</span>
    </div>
  );
}

/**
 * Costumer view — "/costumer-details/:costumerId", reachable only by role
 * "sysadm" (see ProtectedRoute requireRole="sysadm" in
 * App.tsx). Reads an existing costumer when reached with one pre-filled via
 * router state (CostumerAdministrationPage's row click, which skips a
 * round-trip); a direct URL/refresh/bookmark (no router state) falls back
 * to fetching it by id instead, redirecting to "/costumers" if it can't
 * be found. "Rediger kunde" switches it into an editable form in place
 * (in-place rather than a separate page like VehicleDetailsPage/
 * HandleVehiclePage, since costumers only have a handful of editable
 * fields). Department management itself (create/select/delete) lives on its
 * own page — see DepartmentDetailsPage.tsx — reached via "Administration af
 * afdelinger" below.
 *
 * This page's job is purely viewing/editing a costumer that ALREADY exists
 * — creating a new one (including the required "register it on 2hire's own
 * side, then paste the client ID/secret back in" step) is a separate,
 * self-contained flow on CostumerNewPage.tsx ("/costumer-new"), reached via
 * CostumerAdministrationPage's own "Opret kunde" button. Splitting these two
 * apart keeps this page's own state simple (one costumer, either viewed or
 * edited) instead of also juggling "which step of a multi-step creation
 * wizard is this". A costumer whose 2hire registration was interrupted
 * mid-way (CostumerNewPage abandoned without finishing, or without hitting
 * its own "Fortryd") still lands here like any other costumer — it shows up
 * with "Ikke konfigureret" below and CostumerAdministrationPage's own
 * "Mangler 2hire registrering" badge, and can be finished by simply typing
 * the two 2hire fields into the ordinary edit form and saving: handleUpdate
 * below ALSO calls 2hire-subscribe.mts (scoped to just this one costumer)
 * whenever those two fields are actually typed into, whether that's
 * finishing an interrupted draft or just rotating an existing costumer's
 * key — so this page never reintroduces the "credentials saved but nothing
 * ever subscribes the webhook" gap CostumerNewPage was built to close.
 *
 * Costumer lifecycle (see supabase/applied/costumers_add_deactivated_at.sql /
 * costumer_purge_function.sql, and delete-costumer.mts):
 *   - "Bloker kundens adgang" / "Genetabler kundens adgang" — reversible,
 *     blocks login for every user under the costumer (disputes/non-payment).
 *     Backed by costumers.deactivated_at (internal name — the UI-facing
 *     wording is "blocked access", not "deactivated"). Plain client-side
 *     update; no new RLS policy needed.
 *   - "Slet kunden permanent" — the final, IRREVERSIBLE step, only shown
 *     once the costumer's access is already blocked (alongside "Genetabler
 *     kundens adgang" — "Rediger kunde" is hidden in this state instead,
 *     since editing a costumer that's about to be purged isn't meaningful).
 *     Requires typing the costumer's exact name to confirm, then calls
 *     delete-costumer.mts, which purges every trace of the
 *     costumer's data (bookings, vehicles, settings, departments, user
 *     profiles, the costumer row) AND every affected user's Supabase Auth
 *     account — a real client-side delete can't reach auth.users at all,
 *     and the DB-side purge itself is only callable via the service-role
 *     client, never directly from the browser.
 */
export function CostumerDetailsPage() {
  const navigate = useNavigate();
  const {
    costumerId: activeCostumerId,
    costumerName: activeCostumerName,
    afdelingId: activeAfdelingId,
    switchDepartment,
  } = useAuth();
  const location = useLocation();
  const { costumerId } = useParams<{ costumerId: string }>();
  const state = location.state as { costumer?: Costumer } | null;
  const stateCostumer = state?.costumer ?? null;
  // undefined = "haven't fetched yet" (so costumer below falls back to
  // stateCostumer for an instant first paint); null = "fetched, confirmed
  // gone" (e.g. deleted — must NOT fall back to stale state, or the
  // redirect-on-missing-data effect below would never fire).
  const [fetchedCostumer, setFetchedCostumer] = useState<Costumer | null | undefined>(undefined);
  // Starts true whenever there's a costumerId to fetch and no router state
  // already covers it (same lazy-initializer idiom as UserDetailsPage.tsx's
  // own userLoading) — plain `useState(false)` left a one-render race on a
  // fresh mount reached WITHOUT router state (e.g. AdminFrontpage.tsx's own
  // Kunde quick-jump): the redirect-on-missing-data effect below and this
  // state both run as part of the same initial effect flush, so it would
  // still read the OLD (pre-update) `false` and misread "haven't started
  // fetching yet" as "confirmed missing", bouncing straight back to
  // /costumers before the fetch had even begun.
  const [costumerLoading, setCostumerLoading] = useState(() => Boolean(costumerId) && !stateCostumer);
  // fetchedCostumer wins once it arrives, not stateCostumer — router state
  // is only an instant-paint fallback for the moment before the fetch
  // below resolves. It used to be the other way around (state always won),
  // which looked fine for a normal navigation (state IS fresh then) but
  // silently showed STALE data after a hard refresh: browsers keep
  // history.state across a same-URL reload, so location.state can still be
  // populated with whatever was fetched on a PREVIOUS visit — e.g. from
  // before a later schema change, missing fields entirely.
  const costumer = fetchedCostumer !== undefined ? fetchedCostumer : stateCostumer;

  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState(costumer?.name ?? "");
  const [editCvr, setEditCvr] = useState(costumer?.cvr ?? "");
  const [editStreet, setEditStreet] = useState(costumer?.address_street ?? "");
  const [editPostalCity, setEditPostalCity] = useState(costumer?.address_postal_city ?? "");
  const [editCountry, setEditCountry] = useState(costumer?.address_country ?? "");
  const [editContactPerson, setEditContactPerson] = useState(costumer?.contact_person ?? "");
  const [editPhone, setEditPhone] = useState(costumer?.phone ?? "");
  const [editEmail, setEditEmail] = useState(costumer?.email ?? "");
  // Only ever populated by typing — the render logic below (see the 2hire
  // client ID/secret rows) swaps each field to a locked, read-only display
  // (the real id / a fixed mask) the moment it's already set, same
  // treatment as CVR above, so these two only stay wired to an actual
  // <input> while genuinely empty. handleUpdate's own payload construction
  // relies on that: a still-blank value here means "nothing was typed,
  // leave whatever's in the DB alone" (it's either already set — locked, so
  // there was no input to type into — or still empty and the admin simply
  // didn't fill it in this time).
  const [editTwoHireClientId, setEditTwoHireClientId] = useState("");
  const [editTwoHireClientSecret, setEditTwoHireClientSecret] = useState("");
  /** Which ConfirmDialog is open. Opdater no longer confirms (UI rules: only destructive actions do, 2026-12-24 redesign). */
  const [pendingAction, setPendingAction] = useState<"delete" | "deactivate" | "reactivate" | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Local copy of costumer.deactivated_at, updated after a successful
  // deactivate/reactivate — costumer itself comes from router state (set
  // once at mount), so it wouldn't otherwise reflect a toggle made on this
  // same page visit without navigating away and back.
  const [deactivatedAt, setDeactivatedAt] = useState<string | null>(costumer?.deactivated_at ?? null);
  // Bound to the "type the costumer's name to confirm" input in the purge
  // ConfirmDialog — this is the one truly irreversible action in the app,
  // unlike archiving a user (data survives) or deactivating a costumer
  // (reversible), so a plain Ja/Fortryd dialog isn't enough friction.
  const [purgeConfirmText, setPurgeConfirmText] = useState("");
  /** Whether the RAPPORTER button's "not implemented yet" InlinePopup is open — a plain click-to-toggle rather than a `title` tooltip, since hover has no equivalent on iOS/touch (see this project's own outline-button/InlinePopup conventions elsewhere, e.g. NewVehiclePage.tsx's "?" info popovers). */
  const [showRapporterInfo, setShowRapporterInfo] = useState(false);
  /** Drives the "2hire client ID" row's reveal-on-click: masked by default, the eye button triggers "client-id" to show the real value for 5s before it auto-re-masks. Shared self-dismissing-flag hook — see useTimedFlag.ts. */
  const { activeKey: revealedField, trigger: triggerReveal } = useTimedFlag(5000);
  /** Row counts for the AFDELINGER/KØRETØJER/BRUGERE buttons' own tables, scoped to this costumer — drives each button's teal CountBadge. null until loaded (no badge yet). */
  const [departmentsCount, setDepartmentsCount] = useState<number | null>(null);
  const [vehiclesCount, setVehiclesCount] = useState<number | null>(null);
  const [usersCount, setUsersCount] = useState<number | null>(null);
  /** No single department to key useIdentSettings on here (this page spans the whole costumer, and a sysadm has no "home" department of their own) — null always resolves both flags to false (see that hook's own fail-closed doc comment), same approximation AdminFrontpage.tsx accepts for its own costumer-wide Køretøjer/Brugere quick-jump labels. */
  const { useUserIdent, useVehicleIdent } = useIdentSettings(null);
  /** True once the Data Filter popup has been opened at least once — see useCostumerQuickJumpOptions' own `enabled` doc comment. Sticky, same as AdminFrontpage.tsx's own identical flag. */
  const [quickJumpEnabled, setQuickJumpEnabled] = useState(false);
  /** The RAW 2hire client ID, fetched separately via the get_twohire_client_id() RPC rather than the costumer select above — see costumers_scope_twohire_client_id_to_fleetii_admin.sql: the column's SELECT grant was revoked table-wide (an OAuth2 client_id is semi-public in general, but this app scopes it to sysadm specifically, not "any of this costumer's own users"), so the RPC re-checks is_sysadm() itself and returns null for anyone else regardless of this page's own route gate. null while loading or genuinely unset — both render the same empty `<input>` below. */
  const [twoHireClientId, setTwoHireClientId] = useState<string | null>(null);

  const canSubmitEdit =
    editName.trim().length > 0 &&
    editStreet.trim().length > 0 &&
    editPostalCity.trim().length > 0 &&
    editCountry.trim().length > 0 &&
    editContactPerson.trim().length > 0 &&
    editPhone.trim().length > 0 &&
    editEmail.trim().length > 0;

  /** Always (re)fetches the costumer by id — even when router state already has one, since that state can be stale (see costumer's own comment above). stateCostumer still avoids a loading flash for a normal navigation by giving the first paint something to show while this resolves. Resets fetchedCostumer back to undefined FIRST (not just on the initial mount, where it's already undefined) — without this, switching Kunde in the header while already sitting on this page (the "follow the header" effect below navigates to the new costumer's URL, same routed component, no remount) would leave `costumer` pointing at the PREVIOUS costumer's still-truthy fetchedCostumer value until this fetch resolves, rendering the wrong company's data under the new URL instead of the loading state. */
  useEffect(() => {
    if (!costumerId) return;

    let cancelled = false;
    setFetchedCostumer(undefined);
    setCostumerLoading(true);
    void supabase
      .from("costumers")
      .select(
        "costumer_id, name, deactivated_at, cvr, address_street, address_postal_city, address_country, contact_person, phone, email, has_twohire_credentials, has_twohire_client_secret",
      )
      .eq("costumer_id", costumerId)
      .maybeSingle<Costumer>()
      .then(({ data }) => {
        if (cancelled) return;
        setFetchedCostumer(data ?? null);
        setCostumerLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [costumerId]);

  // Populates editName/deactivatedAt once `costumer` resolves asynchronously
  // (the fetch-by-id path above) — their useState initializers only run on
  // the very first render, before that fetch can possibly have completed.
  // Harmless no-op re-set on the (more common) router-state path, where
  // `costumer` is already correct on the first render.
  useEffect(() => {
    if (!costumer) return;
    setEditName(costumer.name ?? "");
    setDeactivatedAt(costumer.deactivated_at ?? null);
    setEditCvr(costumer.cvr ?? "");
    setEditStreet(costumer.address_street ?? "");
    setEditPostalCity(costumer.address_postal_city ?? "");
    setEditCountry(costumer.address_country ?? "");
    setEditContactPerson(costumer.contact_person ?? "");
    setEditPhone(costumer.phone ?? "");
    setEditEmail(costumer.email ?? "");
  }, [costumer]);

  // Redirects back to the sysadm costumer list if the requested
  // costumer couldn't be loaded — mirrors BookingDetailsPage/
  // VehicleDetailsPage/UserDetailsPage's same redirect-on-missing-data
  // pattern.
  useEffect(() => {
    if (costumerId && !costumer && !costumerLoading) {
      navigate("/costumers", { replace: true });
    }
  }, [costumerId, costumer, costumerLoading, navigate]);

  /**
   * Follows the global header's own Kunde/Afdeling scope ("Data Filter",
   * PageHeader.tsx — every sysadm reaching this page has one, the route
   * itself is sysadm-only, see ProtectedRoute above), one combined effect
   * rather than two independent ones so a single pick that changes BOTH at
   * once (picking a specific Afdeling under a DIFFERENT Kunde than the one
   * currently shown — switch-department.mts keeps costumer_id in lockstep
   * with whatever department is picked) can't race two separate navigate()
   * calls against each other and land on the wrong page:
   * - Afdeling changing to a real department wins outright — jumps to that
   *   department's own /department-details with it pre-selected
   *   (departmentId in router state — see DepartmentDetailsPage.tsx's own
   *   selectedDepartmentId initializer). activeCostumerId/activeCostumerName
   *   already reflect that department's own costumer by the time this
   *   effect sees the change (same profile reload switchDepartment does),
   *   so no separate lookup is needed.
   * - Otherwise, Kunde changing to a real, different costumer (Afdeling
   *   staying "Alle", e.g. the Kunde <select> itself, or the Afdeling
   *   <select> reset to "Alle" while a DIFFERENT Kunde was already active)
   *   jumps to that Kunde's own /costumer-details/:costumerId.
   * - Kunde changing to "Alle" (null), or Afdeling resetting to "Alle"
   *   under the SAME Kunde already being viewed, does nothing — there's no
   *   "Alle costumer" details page to jump to, and staying put is correct.
   *
   * Deliberately reacts to CHANGE only (the prevRefs below), not to either
   * value simply differing from this page's own target on mount — this
   * page is routinely reached with a completely different Kunde/Afdeling
   * already active in the header (e.g. via CostumerAdministrationPage's own
   * row click), and that normal navigation must not immediately bounce back
   * out to wherever the header happened to be scoped before. replace (not
   * push): a live scope-follow, not a new history entry to browser-back
   * through.
   */
  const prevActiveCostumerIdRef = useRef(activeCostumerId);
  const prevActiveAfdelingIdRef = useRef(activeAfdelingId);
  useEffect(() => {
    const costumerChanged = activeCostumerId !== prevActiveCostumerIdRef.current;
    const afdelingChanged = activeAfdelingId !== prevActiveAfdelingIdRef.current;
    prevActiveCostumerIdRef.current = activeCostumerId;
    prevActiveAfdelingIdRef.current = activeAfdelingId;
    if (!costumerChanged && !afdelingChanged) return;

    if (afdelingChanged && activeAfdelingId) {
      navigate("/department-details", {
        replace: true,
        state: { costumerId: activeCostumerId, costumerName: activeCostumerName, departmentId: activeAfdelingId },
      });
      return;
    }
    if (costumerChanged && activeCostumerId && activeCostumerId !== costumerId) {
      navigate(`/costumer-details/${activeCostumerId}`, { replace: true });
    }
  }, [activeCostumerId, activeCostumerName, activeAfdelingId, costumerId, navigate]);

  // Row counts for the AFDELINGER/KØRETØJER/BRUGERE grid buttons below.
  useEffect(() => {
    const targetCostumerId = costumer?.costumer_id;
    if (!targetCostumerId) return;

    let cancelled = false;
    void supabase
      .from("departments")
      .select("department_id", { count: "exact", head: true })
      .eq("costumer_id", targetCostumerId)
      .then(({ count }) => {
        if (!cancelled) setDepartmentsCount(count ?? 0);
      });
    void supabase
      .from("vehicle_profiles")
      .select("vehicle_id", { count: "exact", head: true })
      .eq("costumer_id", targetCostumerId)
      .then(({ count }) => {
        if (!cancelled) setVehiclesCount(count ?? 0);
      });
    void supabase
      .from("user_profiles")
      .select("user_id", { count: "exact", head: true })
      .eq("costumer_id", targetCostumerId)
      // Excludes sysadm — that role's own costumer_id is just a Data Filter
      // scope pointer, not real membership, same exclusion DepartmentPage.tsx's
      // own Brugere query uses (2026-09-14 fix, same bug class as
      // AdminFrontpage.tsx/DepartmentDetailsPage.tsx's own BRUGERE badges).
      .neq("role", "sysadm")
      .then(({ count }) => {
        if (!cancelled) setUsersCount(count ?? 0);
      });

    return () => {
      cancelled = true;
    };
  }, [costumer?.costumer_id]);

  // "Køretøjer"/"Brugere" quick-jump options for the header's own Data
  // Filter (see koretoejNavigate/brugerNavigate below) — see
  // useCostumerQuickJumpOptions' own doc comment; enabled only once the
  // popup has actually been opened (quickJumpEnabled, wired via
  // onSwitcherOpenChange below), same lazy-fetch fix as AdminFrontpage.tsx's
  // own identical version of this.
  const { vehicleOptions, userOptions } = useCostumerQuickJumpOptions(costumer?.costumer_id, quickJumpEnabled, {
    useVehicleIdent,
    useUserIdent,
  });

  // The RAW 2hire client ID — see twoHireClientId's own comment above for
  // why this is a separate RPC call rather than part of the costumer select.
  useEffect(() => {
    const targetCostumerId = costumer?.costumer_id;
    if (!targetCostumerId) return;

    let cancelled = false;
    void supabase
      .rpc("get_twohire_client_id", { p_costumer_id: targetCostumerId })
      .then(({ data }) => {
        if (!cancelled) setTwoHireClientId(data ?? null);
      });

    return () => {
      cancelled = true;
    };
  }, [costumer?.costumer_id]);

  /**
   * Saves the edit form. If the 2hire client ID/secret fields were actually
   * typed into (as opposed to left blank, which means "leave unchanged" —
   * see their own comment above), this ALSO calls 2hire-subscribe.mts
   * (scoped to just this one costumer) right after the save succeeds, so
   * setting/rotating a costumer's 2hire credentials here never leaves them
   * saved-but-not-subscribed — see this page's own doc comment for why that
   * matters even though the main creation-time registration flow now lives
   * on CostumerNewPage.tsx. A failed subscribe leaves the typed field
   * values untouched and shows the error under the form, so pressing
   * "Opdater" again is an obvious, safe-looking retry — the Supabase update itself already succeeded by then.
   */
  const handleUpdate = async () => {
    if (!costumer) return;

    setIsSubmitting(true);
    setSubmitError(null);

    const twoHireFieldsTyped = Boolean(editTwoHireClientId.trim() || editTwoHireClientSecret.trim());

    const { error } = await supabase
      .from("costumers")
      .update({
        name: editName.trim(),
        cvr: normalizeNumberSpacing(editCvr) || null,
        address_street: editStreet.trim() || null,
        address_postal_city: editPostalCity.trim() || null,
        address_country: editCountry.trim() || null,
        contact_person: editContactPerson.trim() || null,
        phone: normalizeNumberSpacing(editPhone) || null,
        email: editEmail.trim() || null,
        // Only written when genuinely typed — a blank field here means
        // "leave whatever's already there alone", not "clear it".
        ...(editTwoHireClientId.trim() ? { twohire_client_id: editTwoHireClientId.trim() } : {}),
        ...(editTwoHireClientSecret.trim() ? { twohire_client_secret: editTwoHireClientSecret.trim() } : {}),
      })
      .eq("costumer_id", costumer.costumer_id);

    if (error) {
      setSubmitError(friendlyCostumerError(error, "Kunne ikke opdatere kunden."));
      setIsSubmitting(false);
      return;
    }

    if (twoHireFieldsTyped) {
      try {
        const response = await callFunction("2hire-subscribe", { body: { costumerId: costumer.costumer_id } });

        const result = response.data as { error?: string };
        if (!response.ok) {
          setSubmitError(
            result.error ?? "2hire-oplysningerne blev gemt, men registrering hos 2hire mislykkedes. Prøv at gemme igen.",
          );
          setIsSubmitting(false);
          return;
        }
      } catch {
        setSubmitError(
          "2hire-oplysningerne blev gemt, men kunne ikke kontakte serveren for at fuldføre 2hire-registreringen. Prøv at gemme igen.",
        );
        setIsSubmitting(false);
        return;
      }
    }

    setIsSubmitting(false);
    setPendingAction(null);
    navigate("/costumers");
  };

  /**
   * Permanently purges the costumer — every booking, vehicle, setting,
   * department/user grant, user profile, department, and the costumer row
   * itself, plus every affected user's Supabase Auth account — via
   * delete-costumer.mts (a real client-side delete can't reach auth.users,
   * and the DB-side purge_costumer function is deliberately unreachable
   * from the browser — see both files' headers). Only reachable once
   * deactivatedAt is set and purgeConfirmText matches the costumer's name
   * exactly — both re-checked server-side regardless, this is just the
   * client-side guard that avoids the round-trip for an obviously-blocked
   * attempt.
   */
  const handleDelete = async () => {
    if (!costumer) return;

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const response = await callFunction("delete-costumer", { body: { costumerId: costumer.costumer_id, confirmName: purgeConfirmText } });

      const result = response.data as { error?: string };
      if (!response.ok) {
        setSubmitError(result.error ?? "Kunne ikke slette kunden.");
        setIsSubmitting(false);
        return;
      }
    } catch {
      setSubmitError("Kunne ikke kontakte serveren. Prøv igen senere.");
      setIsSubmitting(false);
      return;
    }

    setIsSubmitting(false);
    setPendingAction(null);
    navigate("/costumers", { replace: true });
  };

  /** Blocks login for every user under this costumer (see costumers_add_deactivated_at.sql — is_admin()/current_department_id()/current_costumer_id() also stop resolving for them, and AuthContext/LoginPage force a sign-out/refuse sign-in client-side). Reversible via handleReactivate. Plain client-side update — costumers_update_sysadm already covers any column, no new RLS policy needed. */
  const handleDeactivate = async () => {
    if (!costumer) return;

    setIsSubmitting(true);
    setSubmitError(null);

    const now = new Date().toISOString();
    const { error } = await supabase
      .from("costumers")
      .update({ deactivated_at: now })
      .eq("costumer_id", costumer.costumer_id);

    if (error) {
      setSubmitError(error.message);
      setIsSubmitting(false);
      return;
    }

    setDeactivatedAt(now);
    setIsSubmitting(false);
    setPendingAction(null);
  };

  /** Reverses handleDeactivate — restores login for this costumer's users. */
  const handleReactivate = async () => {
    if (!costumer) return;

    setIsSubmitting(true);
    setSubmitError(null);

    const { error } = await supabase
      .from("costumers")
      .update({ deactivated_at: null })
      .eq("costumer_id", costumer.costumer_id);

    if (error) {
      setSubmitError(error.message);
      setIsSubmitting(false);
      return;
    }

    setDeactivatedAt(null);
    setIsSubmitting(false);
    setPendingAction(null);
  };

  /** Flådestyring/AFDELINGER/KØRETØJER/BRUGERE all target this costumer, whole-costumer (no department pre-selected) — a switchDepartment(null, costumer.costumer_id) call resolves before navigating, since the destination pages (FleetManagementPage/DepartmentDetailsPage/VehiclesPage/DepartmentPage) now read Kunde/Afdeling scope purely from the global header, not router state. One shared useScopeSwitchGroup rather than 4 independent useScopeSwitch instances — see its own doc comment: each button still shows its OWN "Vent…"/error (compared against scopeSwitch.activeKey), but isSwitching itself is shared, so clicking a second button while the first is still resolving is ignored rather than racing two switchDepartment calls against each other. */
  const scopeSwitch = useScopeSwitchGroup();

  const handleConfirm = async () => {
    if (pendingAction === "delete") {
      await handleDelete();
    } else if (pendingAction === "deactivate") {
      await handleDeactivate();
    } else if (pendingAction === "reactivate") {
      await handleReactivate();
    }
  };

  // While the costumer is still being fetched by id (:costumerId present,
  // no router state yet) — without this guard, the JSX below would try to
  // read costumer.* before it exists.
  if (costumerId && !costumer && costumerLoading) {
    return (
      <PageLoading label="Indlæser kunde…" />
    );
  }
  // costumerId present but the fetch confirmed it's gone — the redirect
  // effect above is about to navigate away; render nothing in the meantime
  // rather than crash on a null costumer.
  if (!costumer) {
    return null;
  }

  /** Resets every edit field to the saved costumer (on opening the form, and on Fortryd). */
  const resetEditFields = () => {
    setEditName(costumer.name ?? "");
    setEditCvr(costumer.cvr ?? "");
    setEditStreet(costumer.address_street ?? "");
    setEditPostalCity(costumer.address_postal_city ?? "");
    setEditCountry(costumer.address_country ?? "");
    setEditContactPerson(costumer.contact_person ?? "");
    setEditPhone(costumer.phone ?? "");
    setEditEmail(costumer.email ?? "");
    setEditTwoHireClientId("");
    setEditTwoHireClientSecret("");
    setSubmitError(null);
  };

  /** One scope-switching pill (switch the header to this costumer, "Alle" departments, then navigate): "Vent…" while its own switch runs, the switch error in an InlinePopup. */
  const scopePill = (key: string, label: string, path: string, count?: number | null) => (
    <div className="relative">
      <Button
        pill
        type="button"
        disabled={scopeSwitch.isSwitching}
        onClick={() => void scopeSwitch.switchAndNavigate(key, null, costumer.costumer_id, path)}
        className="flex w-full items-center justify-center gap-1.5"
      >
        {scopeSwitch.activeKey === key && scopeSwitch.isSwitching ? "Vent…" : label}
        {count !== undefined && <CountBadge inline count={count} />}
      </Button>
      <InlinePopup visible={scopeSwitch.activeKey === key && Boolean(scopeSwitch.error)} message={scopeSwitch.error ?? ""} align="right" />
    </div>
  );

  /** The sheet's pinned footer: Fortryd · Opdater while editing; otherwise Bloker adgang · Rediger, or — once access is blocked — Genetabler adgang · Slet permanent (Rediger is hidden then: only restoring or purging makes sense for a blocked costumer). */
  const footer = isEditing ? (
    <div className="grid grid-cols-2 gap-[10px]">
      <Button
        pill
        type="button"
        disabled={isSubmitting}
        onClick={() => {
          resetEditFields();
          setIsEditing(false);
        }}
      >
        Fortryd
      </Button>
      <Button pill variant="primary" type="button" disabled={!canSubmitEdit || isSubmitting} onClick={() => void handleUpdate()}>
        {isSubmitting ? "Gemmer…" : "Opdater"}
      </Button>
    </div>
  ) : deactivatedAt ? (
    <div className="grid grid-cols-2 gap-[10px]">
      <Button pill type="button" onClick={() => setPendingAction("reactivate")}>
        Genetabler adgang
      </Button>
      <Button
        pill
        variant="danger"
        type="button"
        onClick={() => {
          setPurgeConfirmText("");
          setPendingAction("delete");
        }}
      >
        Slet permanent
      </Button>
    </div>
  ) : (
    <div className="grid grid-cols-2 gap-[10px]">
      <Button pill variant="danger" type="button" onClick={() => setPendingAction("deactivate")}>
        Bloker adgang
      </Button>
      <Button
        pill
        variant="primary"
        type="button"
        onClick={() => {
          resetEditFields();
          setIsEditing(true);
        }}
      >
        Rediger
      </Button>
    </div>
  );

  return (
    <>
      <PageShell>
        <PageHeader
          title={pageTitle(isEditing ? "Rediger kunde" : "Kundedetaljer", costumer.name)}
          titleAside={
            isEditing ? <span className="shrink-0 text-xs whitespace-nowrap text-brand-500 italic">* skal udfyldes</span> : <BriefcaseIcon />
          }
          kundePage={
            costumerId
              ? {
                  costumerId,
                  // "Alle" here means "back to every costumer": clear the
                  // global scope (only if it isn't "Alle" already) and
                  // return to the sysadm front page — this page itself
                  // only ever shows one costumer.
                  onAlle: () => {
                    void (async () => {
                      if (activeCostumerId || activeAfdelingId) await switchDepartment(null);
                      navigate("/admin");
                    })();
                  },
                }
              : undefined
          }
          koretoejNavigate={{ label: "Køretøjer", options: vehicleOptions, onSelect: (id) => navigate(`/vehicle-details/${id}`) }}
          brugerNavigate={{ label: "Brugere", options: userOptions, onSelect: (id) => navigate(`/user-details/${id}`) }}
          onSwitcherOpenChange={(open) => {
            if (open) setQuickJumpEnabled(true);
          }}
        />

        {/*
          Redesign 2026-12-24 (Reservationsdetaljer look, like /admin and
          /department-details): one white sheet with the footer actions pinned.
          View: a details card (CVR, address, contact, 2hire status), then the
          Køretøjer card (Flådekort · Køretøjer) and the Organisation card (Afdelinger ·
          Brugere), each switching the header to this costumer first, and the
          dimmed RAPPORTER. Edit: the form card and a 2hire card.
        */}
        <SheetPanel footer={footer}>
          {isEditing ? (
            <>
              <TileCard>
                <StackedField label="CVR">
                  {/* Locked: CVR is the company's unique registration number and doesn't change (costumers_cvr_unique.sql). */}
                  <input type="text" readOnly disabled value={editCvr || "—"} className={STACKED_INPUT_CLASS} />
                </StackedField>
                <StackedField label="Navn *">
                  <input type="text" value={editName} onChange={(e) => setEditName(e.target.value)} className={STACKED_INPUT_CLASS} />
                </StackedField>
                <StackedField label="Vej og husnr. *">
                  <input type="text" value={editStreet} onChange={(e) => setEditStreet(e.target.value)} className={STACKED_INPUT_CLASS} />
                </StackedField>
                <div className="grid grid-cols-2 gap-[10px]">
                  <StackedField label="Postnr. og by *">
                    <input type="text" value={editPostalCity} onChange={(e) => setEditPostalCity(e.target.value)} className={STACKED_INPUT_CLASS} />
                  </StackedField>
                  <StackedField label="Land *">
                    <input type="text" value={editCountry} onChange={(e) => setEditCountry(e.target.value)} className={STACKED_INPUT_CLASS} />
                  </StackedField>
                </div>
                <StackedField label="Kontaktperson *">
                  <input type="text" value={editContactPerson} onChange={(e) => setEditContactPerson(e.target.value)} className={STACKED_INPUT_CLASS} />
                </StackedField>
                <div className="grid grid-cols-2 gap-[10px]">
                  <StackedField label="Telefon *">
                    <input type="tel" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} className={STACKED_INPUT_CLASS} />
                  </StackedField>
                  <StackedField label="E-mail *">
                    <input type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} className={STACKED_INPUT_CLASS} />
                  </StackedField>
                </div>
              </TileCard>

              {/* 2hire credentials: each is locked (masked) once set and only typed into while empty; typing either one also re-subscribes the webhook on Opdater (see handleUpdate). The client ID can be shown for 5 s with the eye button; the secret never. */}
              <TileCard title="2hire">
                <StackedField label="Client ID">
                  {twoHireClientId ? (
                    <span className="relative flex">
                      <input
                        type="text"
                        readOnly
                        disabled
                        value={revealedField === "client-id" ? twoHireClientId : "**********"}
                        className={`${STACKED_INPUT_CLASS} pr-11`}
                      />
                      <button
                        type="button"
                        onClick={() => triggerReveal("client-id")}
                        aria-label={revealedField === "client-id" ? "2hire client ID vist" : "Vis 2hire client ID"}
                        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-brand-500 transition hover:text-brand-700"
                      >
                        <EyeGlyph className="h-4 w-4" />
                      </button>
                    </span>
                  ) : (
                    <input
                      type="text"
                      value={editTwoHireClientId}
                      onChange={(e) => setEditTwoHireClientId(e.target.value)}
                      placeholder="Indtast 2hire Client ID"
                      className={STACKED_INPUT_CLASS}
                    />
                  )}
                </StackedField>
                <StackedField label="Client secret">
                  {costumer.has_twohire_client_secret ? (
                    <input type="text" readOnly disabled value="**********" className={STACKED_INPUT_CLASS} />
                  ) : (
                    <input
                      type="password"
                      value={editTwoHireClientSecret}
                      onChange={(e) => setEditTwoHireClientSecret(e.target.value)}
                      placeholder="Indtast 2hire Client Secret"
                      className={STACKED_INPUT_CLASS}
                    />
                  )}
                </StackedField>
              </TileCard>

              {submitError && <p className="text-sm text-red-700">{submitError}</p>}
            </>
          ) : (
            <>
              {/* The customer's details as bordered value tiles, like /vehicle-details (user request 2026-12-24): CVR · Kontaktperson, Telefon · E-mail, then Adresse and 2hire full width. Telefon/E-mail are tap-to-call/mail links. */}
              <div className="grid grid-cols-2 gap-2">
                <InfoTile label="CVR">{costumer.cvr ?? "—"}</InfoTile>
                <InfoTile label="Kontaktperson">{costumer.contact_person ?? "—"}</InfoTile>
                <InfoTile label="Telefon">
                  {costumer.phone ? (
                    <a href={`tel:${costumer.phone.replace(/\s+/g, "")}`} className="text-accent-700 underline">
                      {costumer.phone}
                    </a>
                  ) : (
                    "—"
                  )}
                </InfoTile>
                <InfoTile label="E-mail">
                  {costumer.email ? (
                    <a href={`mailto:${costumer.email}`} className="text-accent-700 underline">
                      {costumer.email}
                    </a>
                  ) : (
                    "—"
                  )}
                </InfoTile>
                <InfoTile label="Adresse" className="col-span-2">
                  {[costumer.address_street, costumer.address_postal_city, costumer.address_country].filter(Boolean).join(", ") || "—"}
                </InfoTile>
                <InfoTile label="2hire" className="col-span-2">
                  {costumer.has_twohire_credentials ? (
                    <span className="text-green-700">Konfigureret</span>
                  ) : (
                    <span className="text-amber-700">Ikke konfigureret</span>
                  )}
                </InfoTile>
              </div>
              {deactivatedAt && <p className="text-sm font-medium text-red-700">Kundens adgang er blokeret — alle brugere er låst ude.</p>}

              <ActionCard title="Køretøjer" icon={<CarIcon />}>
                {scopePill("fleet", "Flådekort", "/fleet-map")}
                {scopePill("koretojer", "Køretøjer", "/fleet-table", vehiclesCount)}
              </ActionCard>

              <ActionCard title="Organisation" icon={<UsersIcon />}>
                {scopePill("afdelinger", "Afdelinger", "/department-details", departmentsCount)}
                {scopePill("brugere", "Brugere", "/department", usersCount)}
              </ActionCard>

              {/* RAPPORTER: dimmed, a tap shows "Ikke implementeret endnu" (as on /admin). */}
              <div className="relative">
                <Button variant="secondary" type="button" onClick={() => setShowRapporterInfo((prev) => !prev)} className="w-full opacity-50">
                  RAPPORTER
                </Button>
                {showRapporterInfo && <ClickOutsideOverlay onClick={() => setShowRapporterInfo(false)} />}
                <InlinePopup visible={showRapporterInfo} align="right" message="Ikke implementeret endnu" />
              </div>

              {submitError && !pendingAction && <p className="text-sm text-red-700">{submitError}</p>}
            </>
          )}
        </SheetPanel>
      </PageShell>

      {pendingAction && (
        <ConfirmDialog
          message={
            pendingAction === "delete" ? (
              <>
                <p>
                  Dette sletter PERMANENT al data for "{costumer.name ?? "denne kunde"}" — bookinger, køretøjer, indstillinger og
                  brugerkonti. Kan ikke fortrydes.
                </p>
                <p className="mt-2">Skriv kundens navn for at bekræfte:</p>
                <input
                  type="text"
                  value={purgeConfirmText}
                  onChange={(e) => setPurgeConfirmText(e.target.value)}
                  placeholder={costumer.name ?? ""}
                  aria-label="Kundens navn"
                  className={`mt-1.5 ${STACKED_INPUT_CLASS}`}
                />
              </>
            ) : pendingAction === "deactivate" ? (
              "Er du sikker på, at du vil blokere kundens adgang? Alle brugere under kunden bliver låst ude med det samme."
            ) : (
              "Er du sikker på, at du vil genetablere kundens adgang? Alle brugere under kunden får adgang igen."
            )
          }
          error={submitError}
          onCancel={() => setPendingAction(null)}
          onConfirm={() => void handleConfirm()}
          isPending={isSubmitting}
          confirmLabel={pendingAction === "delete" ? "Slet" : pendingAction === "deactivate" ? "Bloker" : "Genetabler"}
          confirmDisabled={pendingAction === "delete" && (!costumer.name?.trim() || purgeConfirmText.trim() !== costumer.name.trim())}
          confirmPendingLabel={pendingAction === "delete" ? "Sletter…" : pendingAction === "deactivate" ? "Blokerer…" : "Genetablerer…"}
        />
      )}
    </>
  );
}
