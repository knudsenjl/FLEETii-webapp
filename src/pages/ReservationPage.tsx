import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { isAnyAdmin, isReceptionist, isSysadm as isSysadmRole } from "../lib/roles";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { Button } from "../components/Button";
import { TimeSelect } from "../components/TimeSelect";
import { InlinePopup } from "../components/InlinePopup";
import { BriefcaseIcon, ChevronDownIcon, ChevronRightIcon, ClockIcon } from "../components/LineIcons";
import { SheetPanel } from "../components/SheetPanel";
import { StackedField, TileCard } from "../components/TileCard";
import { STACKED_INPUT_CLASS } from "../lib/formStyles";
import { supabase } from "../lib/supabase";
import { fetchAllPages } from "../lib/bookingWindows";
import { newReservationFlowId } from "../lib/reservationFlow";
import type { EditingBooking } from "../lib/bookings";
import {
  addDaysToDate,
  ceilToDanishInterval,
  danishLocalToUtcIso,
  danishPartsToUtcMs,
  toUtcMs,
  utcMsToDanishParts,
  utcToDanishParts,
  type DanishParts,
} from "../lib/time";
import {
  ANDET_VALUE,
  fetchSettingText,
  fetchSettingUnion,
  isSettingTilladt,
  sortAnvendelserWithAndetLast,
} from "../lib/settings";
import { DROP_IN_DEFAULT_ANVENDELSE, dropInGuestKeyOf, dropInLabel, isLostDropInFlow, readDropInGuest } from "../lib/dropIn";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { useTimedFlag } from "../hooks/useTimedFlag";

/**
 * Every field this page's form needs to fully restore itself — stashed into
 * this page's OWN history entry (replace, not push) right before "Find
 * ledige"/"Skift køretøj" navigates to AvailablePage, and read back on
 * mount. Without this, a browser back-navigation from AvailablePage remounts
 * this page fresh: React Router's history state is only ever what a
 * navigate() call explicitly set on an entry, never a live mirror of a
 * component's local useState — so everything typed just vanished. The app's
 * own "Fortryd"/back buttons never had this problem (they don't return HERE
 * at all), only the browser's native back button does.
 */
type ReservationFormSnapshot = {
  selectedDepartmentId: string;
  bruger: string;
  anvendelseOption: string;
  anvendelseCustom: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  startIsNow: boolean;
  endIgnored: boolean;
};

/** Hardcoded fallbacks used whenever "Standard varighed"/"Standard interval" (department_settings/user_settings, see StandardSettings.tsx) has no value for the current user/department. */
const DEFAULT_DURATION_MINUTES = 3 * 60;
const DEFAULT_INTERVAL_MINUTES = 15;

/** Every `stepMinutes` of the day as "HH:mm" strings, for the Start/Slut TimeSelect dropdowns — step comes from "Standard interval" (falling back to DEFAULT_INTERVAL_MINUTES). "00" is a valid "Standard interval" value in its own right (see lib/time.ts's ceilToDanishInterval) but isn't a meaningful STEP size — falls back to 1-minute granularity (every minute of the day, fully browsable) rather than dividing by zero. */
function buildTimeOptions(stepMinutes: number): string[] {
  const step = stepMinutes > 0 ? stepMinutes : 1;
  const count = Math.floor((24 * 60) / step);
  return Array.from({ length: count }, (_, i) => {
    const totalMinutes = i * step;
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  });
}

/** Parses a "Standard varighed" value ("HH:MM") into a minute count, or null if it's missing/malformed — callers fall back to DEFAULT_DURATION_MINUTES in that case. */
function parseHHMMToMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes >= 60) return null;
  return hours * 60 + minutes;
}

/**
 * The Danish wall-clock date/time `minutes` of real elapsed time after
 * `parts` — e.g. Start + "Standard varighed" — computed on the UTC instant,
 * so it stays correct across a DST switch.
 */
function danishPartsPlusMinutes(parts: DanishParts, minutes: number): DanishParts {
  return utcMsToDanishParts(danishPartsToUtcMs(parts) + minutes * 60_000);
}

/**
 * Step 1 of the booking flow ("/reservation"): pick who the reservation is
 * for (admins pick from their department's users; regular users always book
 * for themselves), what it's for, and the start/end date+time. Defaults to
 * "now" through "+Standard varighed" (falling back to +3 hours when unset),
 * with the Start/Slut TimeSelect stepping by "Standard interval" (falling
 * back to 15 minutes) — see StandardSettings.tsx. Continues to AvailablePage
 * (via router state, not a DB write yet) once "Find ledigt køretøj" is pressed. No
 * DB write happens on this page itself, whether creating or editing — the
 * actual insert/update only ever happens on ConfirmPage's "Bekræft".
 * When editing an existing booking (reached via BookingDetailsPage's
 * "Rediger reservation"), "Find ledigt køretøj" is instead two buttons: "Bekræft/
 * skift køretøj" (same action as "Find ledigt køretøj" — always goes through AvailablePage,
 * even to just keep the same vehicle, so the current period's actual
 * availability is checked and shown rather than only discovered as an error
 * on ConfirmPage; AvailablePage lets this booking's own current vehicle
 * bypass the department filter there, see its availableVehicles, so it's
 * reachable for reselection) and "Fortryd" (abandons the edit, no DB
 * changes, back to the booking's detail page).
 *
 * For a sysadm (no department of their own — see isSysadm), an
 * extra required "Kunde/afdeling" row comes first, letting them pick which
 * department platform-wide this booking belongs to — every department,
 * shown as "Kunde / Afdeling" (departmentOptions), same convention as
 * PageHeader's own Kunde/Afdeling labels. That pick is what actually scopes
 * AvailablePage's vehicle list (not afdelingId, which is null for them) and
 * is what ConfirmPage eventually writes as the booking's department_id.
 * Pre-filled to the booking's own current department when editing (via
 * EditingBooking's departmentId), unset when creating a brand-new one —
 * "Find ledigt køretøj"/"Bekræft/skift køretøj" both stay disabled until it's
 * chosen. The "Bruger" picker is gated on it too: disabled and scoped to
 * ONLY that department's own users (departmentUsers) rather than every user
 * platform-wide, and cleared back to unset the moment "Kunde/afdeling"
 * itself changes (the old pick may not even belong to the new department).
 * Every other role never sees the "Kunde/afdeling" row at all: they pick
 * the department in the title-bar Afdeling dropdown instead (afdelingId,
 * starting on the Hjemmeafdeling; an edit works in the booking's own
 * department — see useBookingLifecycle's goToEditBooking), and that choice
 * carries on to AvailablePage/ConfirmPage (withCurrentScope).
 *
 * Drop-in mode (router state `dropInGuest`, from DropInGuestPage.tsx): the
 * booking is for a walk-in guest, not a FLEETii user — the Bruger picker
 * becomes a read-only "Drop-in: ‹navn›", Anvendelse starts as "Prøvekørsel",
 * Start defaults to "Nu" (a walk-in usually drives off right away — user
 * decision 2026-09-26; the receptionist can still switch it off), Slut
 * can't be switched off (a drop-in must end — the guest's link window is
 * derived from it), and the guest rides along to AvailablePage/ConfirmPage.
 *
 * Layout (2026-12-23): the Reservationsdetaljer look without a map —
 * SheetPanel with a "Reservation" card (Kunde/afdeling, Bruger, Anvendelse as one
 * field that becomes a text box on "Andet") and a "Tidspunkt" card (Start/Slut
 * with "Nu"/"Uden slut" chips), the main button pinned at the bottom.
 */
export function ReservationPage() {
  const { session, profile, afdelingId, afdeling, costumerName, withCurrentScope } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const editing = (location.state as { editing?: EditingBooking } | null)?.editing ?? null;
  /** Present only when this page was reached via a browser back-navigation from AvailablePage — see ReservationFormSnapshot's own doc comment. Wins over every other default below, but never over editing's OWN fields where a snapshot field is itself blank (e.g. anvendelseCustom empty) — see each initializer. */
  const formSnapshot = (location.state as { formSnapshot?: ReservationFormSnapshot } | null)?.formSnapshot ?? null;
  /** Set only in drop-in mode — see this component's doc comment. Survives a browser back-navigation from AvailablePage, since handleFindAvailable's snapshot keeps the rest of this entry's state. */
  const dropInGuest = readDropInGuest(location.state);
  /** "Drop-in: ‹navn›" whenever the booking is for a drop-in guest — a new one (dropInGuest) or one being edited (editing.isGuest). Non-null means: no Bruger to pick, Slut required, and (when editing) ConfirmPage leaves user_id NULL. */
  const dropInBrugerLabel = dropInGuest
    ? dropInLabel(dropInGuest.name)
    : editing?.isGuest
      ? (editing.userLabel ?? dropInLabel(null))
      : null;
  const isAdmin = isAnyAdmin(profile?.role);
  /** A sysadm has no department of their own (platform-wide role) — for them alone, the "Kunde/afdeling" row below is what actually picks which department this booking belongs to (and which department's vehicles AvailablePage shows), rather than defaulting to afdelingId the way every other role does. */
  const isSysadm = isSysadmRole(profile?.role);
  /** Pre-fills to the booking being edited's own current department (see EditingBooking's departmentId) — otherwise unset, requiring an explicit pick, same as bruger's own editing?.userId prefill just below. */
  const [selectedDepartmentId, setSelectedDepartmentId] = useState(
    formSnapshot?.selectedDepartmentId ?? editing?.departmentId ?? "",
  );
  /**
   * The department this booking is made in, and so the one whose settings
   * apply (Anvendelse, Standard varighed/interval, Tillad uden slut, Bruger-
   * ID): the "Kunde/afdeling" pick for a sysadm, the page's department for
   * everyone else. Before code review M11 the settings always used
   * afdelingId, which for a sysadm is the page scope (often "Alle"), not
   * the department they picked.
   */
  const bookingDepartmentId = isSysadm ? selectedDepartmentId || null : afdelingId;

  // Loads only the booking department's own users (plus, for a non-sysadm,
  // their own row — see departmentUsers below), re-fetched whenever that
  // department changes. It used to load every user RLS shows and filter in
  // the browser (code review 2026-12-27, L1).
  const ownUserId = session?.user.id ?? null;
  useEffect(() => {
    if (!bookingDepartmentId) {
      setUsers([]);
      setUsersFor(bookingDepartmentId);
      return;
    }
    let cancelled = false;
    let query = supabase.from("user_profiles").select("user_id, email, user_ident, department_id").is("deleted_at", null);
    query =
      isSysadm || !ownUserId
        ? query.eq("department_id", bookingDepartmentId)
        : query.or(`department_id.eq.${bookingDepartmentId},user_id.eq.${ownUserId}`);
    void query.order("email").then(({ data, error: usersError }) => {
      if (cancelled) return;
      if (usersError) {
        setError(usersError.message);
        return;
      }
      setUsers(
        (data ?? []).filter(
          (u): u is { user_id: string; email: string; user_ident: string | null; department_id: string | null } => Boolean(u.email),
        ),
      );
      setUsersFor(bookingDepartmentId);
    });
    return () => {
      cancelled = true;
    };
  }, [bookingDepartmentId, isSysadm, ownUserId]);
  /** Whether bookingDepartmentId's department shows the Bruger-ID value (vs. plain E-mail) below — see useIdentSettings' own doc comment. Same pattern as AllBookingsPage.tsx/BookingDetailsPage.tsx: the label is always "Bruger", only the value source swaps — this is the actual required field for picking who a booking is for, not an optional extra. */
  const { useUserIdent } = useIdentSettings(bookingDepartmentId);
  const [departmentOptions, setDepartmentOptions] = useState<
    { department_id: string; name: string; costumerName: string | null }[]
  >([]);
  // bruger is a user_id (uuid) now, not an email (see
  // supabase/bookings_user_to_user_id.sql) — session.user.id is already
  // exactly that for a non-admin booking for themselves. When editing an
  // existing booking, editing.userId (whoever it was originally for) wins
  // over both defaults.
  const [bruger, setBruger] = useState(formSnapshot?.bruger ?? editing?.userId ?? (isAdmin ? "" : session?.user.id ?? ""));
  const [anvendelseOption, setAnvendelseOption] = useState(formSnapshot?.anvendelseOption ?? "");
  const [anvendelseCustom, setAnvendelseCustom] = useState(formSnapshot?.anvendelseCustom ?? "");
  /** Set when the user picks "Andet": the Anvendelse text box then takes focus as it appears (not when it appears from a prefill). */
  const focusAnvendelseText = useRef(false);
  /** The actual "anvendelse" value used downstream — the selected option, or (when ANDET_VALUE is picked) the user's own free-text reason. */
  const anvendelse = anvendelseOption === ANDET_VALUE ? anvendelseCustom : anvendelseOption;
  const [anvendelseOptions, setAnvendelseOptions] = useState<string[]>([]);
  const [users, setUsers] = useState<
    { user_id: string; email: string; user_ident: string | null; department_id: string | null }[]
  >([]);
  /** The department `users` was loaded for (undefined until the first load) — the M12 Bruger check below only trusts a list that belongs to the current department. */
  const [usersFor, setUsersFor] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  /** Loads EVERY department platform-wide, each carrying its own costumer's name, for the "Kunde/afdeling" row's select — sysadm only, same query/shape as AuthContext's loadAvailableDepartments/ConfirmPage's own former version of this effect (departments' and costumers' SELECT RLS are both unrestricted for any authenticated user). */
  useEffect(() => {
    if (!isSysadm) return;

    let cancelled = false;
    // Paged (code review 2026-12-27, L2): the platform-wide list can pass 1000 rows.
    void fetchAllPages((from, to) =>
      supabase
        .from("departments")
        .select("department_id, name, costumers(name)")
        .order("name", { ascending: true })
        .order("department_id", { ascending: true })
        .range(from, to)
        .returns<{ department_id: string; name: string; costumers: { name: string } | null }[]>(),
    )
      .catch(() => [])
      .then((data) => {
        if (cancelled) return;
        setDepartmentOptions(
          data.map((row) => ({
            department_id: row.department_id,
            name: row.name,
            costumerName: row.costumers?.name ?? null,
          })),
        );
      });

    return () => {
      cancelled = true;
    };
  }, [isSysadm]);

  /** Loads the "Anvendelse" dropdown's options as the union of the user's own department's list (department_settings) and their personal extra options (user_settings) — see fetchSettingUnion. ANDET_VALUE is guaranteed present here even if it's missing from BOTH fetched rows (a department created before backfill_and_seed_default_anvendelse.sql, or bookingDepartmentId === null — a sysadm who hasn't picked Kunde/afdeling yet — never resolves a department_settings row to seed it from at all) — the option to type a free-text reason must always exist, not just whenever the DB happens to have been seeded. Always sorted to the end, regardless of where it sits (or whether it was just appended). */
  /** The department anvendelseOptions was loaded for (undefined until the first load), so the department-switch check below never judges the form against another department's list. */
  const [anvendelseOptionsFor, setAnvendelseOptionsFor] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    const departmentId = bookingDepartmentId;
    void fetchSettingUnion("Anvendelse", profile?.user_id, departmentId)
      .then((values) => (values.includes(ANDET_VALUE) ? values : [...values, ANDET_VALUE]))
      .then(sortAnvendelserWithAndetLast)
      .then((values) => {
        // A slower answer for the previous department must not overwrite this one's.
        if (cancelled) return;
        setAnvendelseOptions(values);
        setAnvendelseOptionsFor(departmentId);
      });
    return () => {
      cancelled = true;
    };
  }, [profile?.user_id, bookingDepartmentId]);

  /** Whether a non-admin user may create an open-ended ("Ingen slutdato") reservation, per Tillad_reservation_uden_sluttidspunkt. Admins can always do so regardless — see handleEndIgnoreToggle. */
  const [userMayIgnoreEnd, setUserMayIgnoreEnd] = useState(false);
  const canIgnoreEnd = isAdmin || userMayIgnoreEnd;
  /** The department userMayIgnoreEnd was loaded for — same purpose as anvendelseOptionsFor. */
  const [userMayIgnoreEndFor, setUserMayIgnoreEndFor] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    const departmentId = bookingDepartmentId;
    void isSettingTilladt("Tillad_reservation_uden_sluttidspunkt", profile?.user_id, departmentId).then((allowed) => {
      if (cancelled) return;
      setUserMayIgnoreEnd(allowed);
      setUserMayIgnoreEndFor(departmentId);
    });
    return () => {
      cancelled = true;
    };
  }, [profile?.user_id, bookingDepartmentId]);

  /** "Standard varighed"/"Standard interval" overrides (see StandardSettings.tsx) — null while loading or when neither user_settings nor department_settings has a value, in which case DEFAULT_DURATION_MINUTES/DEFAULT_INTERVAL_MINUTES are used instead. */
  const [standardDurationMinutes, setStandardDurationMinutes] = useState<number | null>(null);
  const [standardIntervalMinutes, setStandardIntervalMinutes] = useState<number | null>(null);
  useEffect(() => {
    void fetchSettingText("Standard_varighed", profile?.user_id, bookingDepartmentId).then((raw) => {
      setStandardDurationMinutes(raw ? parseHHMMToMinutes(raw) : null);
    });
    void fetchSettingText("Standard_interval", profile?.user_id, bookingDepartmentId).then((raw) => {
      const parsed = raw ? Number.parseInt(raw, 10) : NaN;
      // >= 0, not > 0 — "00" (parsed to 0) is a real, meaningful override
      // (see ceilToDanishInterval: 0 means "no rounding, start right now"), not
      // the same as "no override configured" (raw itself null/missing).
      setStandardIntervalMinutes(Number.isFinite(parsed) && parsed >= 0 ? parsed : null);
    });
  }, [profile?.user_id, bookingDepartmentId]);

  const effectiveDurationMinutes = standardDurationMinutes ?? DEFAULT_DURATION_MINUTES;
  const effectiveIntervalMinutes = standardIntervalMinutes ?? DEFAULT_INTERVAL_MINUTES;
  const timeOptions = useMemo(() => buildTimeOptions(effectiveIntervalMinutes), [effectiveIntervalMinutes]);

  /** Pre-selects the booking-being-edited's Anvendelse once the options list has loaded — a plain "Anvendelse" match wins if the loaded list still has that exact option, otherwise it's treated as a free-text "Andet" reason (mirrors how the anvendelse getter below reconstructs the same distinction on submit). Guarded by editingPrefilled so a later options reload (e.g. afdelingId somehow changing) never clobbers a value the admin has since edited by hand — starts already-true when restoring from formSnapshot (both editing AND bouncing back from AvailablePage via "Skift køretøj"), since anvendelseOption/anvendelseCustom already came from the snapshot above and this effect must not overwrite them. */
  const editingAnvendelsePrefilled = useRef(Boolean(formSnapshot));
  useEffect(() => {
    if (!editing || editingAnvendelsePrefilled.current || anvendelseOptions.length === 0) return;
    editingAnvendelsePrefilled.current = true;
    if (anvendelseOptions.includes(editing.anvendelse)) {
      setAnvendelseOption(editing.anvendelse);
    } else {
      setAnvendelseOption(ANDET_VALUE);
      setAnvendelseCustom(editing.anvendelse);
    }
  }, [editing, anvendelseOptions]);

  /** Drop-in mode: pre-selects "Prøvekørsel" once the options have loaded — the plain option if the department has it, otherwise as a free-text "Andet" reason. Same run-once/formSnapshot guard as editingAnvendelsePrefilled just above. */
  const dropInAnvendelsePrefilled = useRef(Boolean(formSnapshot));
  useEffect(() => {
    if (!dropInGuest || dropInAnvendelsePrefilled.current || anvendelseOptions.length === 0) return;
    dropInAnvendelsePrefilled.current = true;
    if (anvendelseOptions.includes(DROP_IN_DEFAULT_ANVENDELSE)) {
      setAnvendelseOption(DROP_IN_DEFAULT_ANVENDELSE);
    } else {
      setAnvendelseOption(ANDET_VALUE);
      setAnvendelseCustom(DROP_IN_DEFAULT_ANVENDELSE);
    }
  }, [dropInGuest, anvendelseOptions]);

  // A sysadm has no department of their own, so "Bruger" is scoped to
  // whichever department they picked in "Kunde/afdeling" instead of
  // afdelingId — empty (and the Bruger select disabled, see above) until
  // one is chosen, never "every user platform-wide": picking a department
  // first is what makes the Bruger list meaningful at all.
  //
  // A plain admin can always book for THEMSELVES too, regardless of
  // whether the page's department (afdelingId) happens to be their own
  // hjemmeafdeling — an admin with a user_departments grant for another
  // department would otherwise vanish from their own Bruger list the
  // moment they pick it in the title-bar dropdown, since their
  // user_profiles.department_id (home department) no longer matches
  // afdelingId. Their own row is always RLS-visible regardless (see
  // user_profiles_select_own), so `users` already has it — just add it
  // back in here instead of letting the department filter drop it.
  const departmentUsers = useMemo(
    () =>
      isSysadm
        ? users.filter((u) => u.department_id === selectedDepartmentId)
        : users.filter((u) => u.department_id === afdelingId || u.user_id === session?.user.id),
    [users, isSysadm, selectedDepartmentId, afdelingId, session?.user.id],
  );

  // The form's Start/Slut state is the DANISH date/time the user sees and
  // types (see lib/time.ts) — converted to UTC only in currentPeriod() below,
  // on the way out.
  const now = ceilToDanishInterval(Date.now(), effectiveIntervalMinutes);
  const end = danishPartsPlusMinutes(now, effectiveDurationMinutes);
  /** A NEW drop-in starts with "Nu" on by default — see this component's doc comment. */
  const dropInStartsNow = Boolean(dropInGuest);
  const exactNow = utcMsToDanishParts(Date.now());
  const initialStart = formSnapshot
    ? { date: formSnapshot.startDate, time: formSnapshot.startTime }
    : editing
      ? utcToDanishParts(editing.startIso)
      : dropInStartsNow
        ? exactNow
        : now;
  const initialEnd = formSnapshot
    ? { date: formSnapshot.endDate, time: formSnapshot.endTime }
    : editing?.endIso
      ? utcToDanishParts(editing.endIso)
      : dropInStartsNow
        ? danishPartsPlusMinutes(exactNow, effectiveDurationMinutes)
        : end;
  /** Adds minutes to a "HH:mm" time, reporting how many calendar days the result rolled over (can be negative). */
  const addMinutes = (time: string, minutes: number): { time: string; daysAdded: number } => {
    const [hours, mins] = time.split(":").map(Number);
    const totalMinutes = hours * 60 + mins + minutes;
    const daysAdded = Math.floor(totalMinutes / (24 * 60));
    const total = totalMinutes - daysAdded * 24 * 60;
    return {
      time: `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`,
      daysAdded,
    };
  };

  const [startDate, setStartDate] = useState(initialStart.date);
  const [endDate, setEndDate] = useState(initialEnd.date);
  const [startTime, setStartTime] = useState(initialStart.time);
  const [endTime, setEndTime] = useState(initialEnd.time);
  /** When true (the "Nu" clock icon button is pressed/active), Start is locked to the current moment and its fields are disabled — see handleNowToggle. */
  // A restored formSnapshot (Back from Ledige køretøjer) keeps the user's own
  // choice; only a fresh drop-in starts with "Nu" on. It used to be OR-ed, so
  // "Nu" came back on after Back even when the user had turned it off (code
  // review 2026-12-27, L8).
  const [startIsNow, setStartIsNow] = useState(formSnapshot ? formSnapshot.startIsNow : dropInStartsNow);
  /** When true, End is cleared and its fields are replaced by an "Ingen slutdato" label — see handleEndIgnoreToggle. Starts true when editing a booking that was itself open-ended (endIso null), or when restoring a formSnapshot that had it on. */
  const [endIgnored, setEndIgnored] = useState(formSnapshot?.endIgnored ?? Boolean(editing && editing.endIso === null));
  /** The End date/time as they were right before "ignore" was turned on, restored if it's turned back off. */
  const ignoredEndRef = useRef<{ date: string; time: string } | null>(null);
  const { activeKey: warningKey, trigger: triggerWarning } = useTimedFlag();

  /**
   * Code review M12: once the booking's department has been switched (the
   * title-bar Afdeling, or a sysadm's Kunde/afdeling), the form must not
   * keep values that only made sense in the old department — that could
   * create a booking for a user outside the department, with an Anvendelse
   * it doesn't offer, or open-ended where it isn't allowed. So, judged only
   * against data loaded for the NEW department (the *For states above):
   *   * Bruger is cleared if that user isn't in the new department's list,
   *   * Anvendelse is cleared if the new list doesn't offer it (a free-text
   *     "Andet" reason stays — Andet is always offered),
   *   * "Uden slut" is turned off, restoring a Slut, if a non-admin may not
   *     book open-ended there.
   * Nothing is checked before the first switch, so a prefilled edit or a
   * restored formSnapshot is never touched on load.
   */
  const initialDepartmentRef = useRef(bookingDepartmentId);
  const departmentSwitchedRef = useRef(false);
  useEffect(() => {
    if (bookingDepartmentId !== initialDepartmentRef.current) departmentSwitchedRef.current = true;
    if (!departmentSwitchedRef.current) return;

    if (usersFor === bookingDepartmentId && bruger && !departmentUsers.some((u) => u.user_id === bruger)) {
      setBruger("");
    }
    if (
      anvendelseOptionsFor === bookingDepartmentId &&
      anvendelseOption &&
      anvendelseOption !== ANDET_VALUE &&
      !anvendelseOptions.includes(anvendelseOption)
    ) {
      setAnvendelseOption("");
    }
    if (userMayIgnoreEndFor === bookingDepartmentId && endIgnored && !isAdmin && !userMayIgnoreEnd) {
      const restored = ignoredEndRef.current ?? danishPartsPlusMinutes({ date: startDate, time: startTime }, effectiveDurationMinutes);
      setEndDate(restored.date);
      setEndTime(restored.time);
      setEndIgnored(false);
    }
  }, [
    bookingDepartmentId,
    usersFor,
    bruger,
    departmentUsers,
    anvendelseOptionsFor,
    anvendelseOption,
    anvendelseOptions,
    userMayIgnoreEndFor,
    endIgnored,
    isAdmin,
    userMayIgnoreEnd,
    startDate,
    startTime,
    effectiveDurationMinutes,
  ]);

  /**
   * Once "Standard varighed" has resolved (found or not — standardDurationMinutes
   * is only null while still loading), re-applies End as Start + that
   * duration — the initial `end`/initialEnd computed above already used
   * effectiveDurationMinutes, but only as a useState *initializer*, which
   * doesn't re-run once the async fetch settles after first render. Skipped
   * when editing an existing booking (that already has its own concrete
   * End) and guarded to run only once, so it can't clobber an End the user
   * has since edited by hand — starts already-applied when restoring from
   * formSnapshot too, for the same reason: initialEnd already came from the
   * snapshot, not effectiveDurationMinutes, and must not be overwritten.
   */
  const durationAppliedRef = useRef(Boolean(formSnapshot));
  useEffect(() => {
    if (editing || standardDurationMinutes === null || durationAppliedRef.current) return;
    durationAppliedRef.current = true;
    const newEnd = danishPartsPlusMinutes({ date: startDate, time: startTime }, standardDurationMinutes);
    setEndDate(newEnd.date);
    setEndTime(newEnd.time);
  }, [editing, standardDurationMinutes]);

  /**
   * Same reapplication as durationAppliedRef just above, but for "Standard
   * interval" and Start rather than "Standard varighed" and End — the
   * initial `now`/initialStart computed above already used
   * effectiveIntervalMinutes, but again only as a useState *initializer*.
   * Recomputes both Start (ceilToDanishInterval against a fresh "now") AND End
   * (Start + whatever duration is currently known — effectiveDurationMinutes
   * already falls back to the default while that's still loading, and gets
   * corrected by durationAppliedRef above once it resolves, regardless of
   * which of these two effects happens to fire first). Same
   * editing/formSnapshot/run-once guards as durationAppliedRef.
   */
  const intervalAppliedRef = useRef(Boolean(formSnapshot));
  useEffect(() => {
    if (editing || dropInStartsNow || standardIntervalMinutes === null || intervalAppliedRef.current) return;
    intervalAppliedRef.current = true;
    const start = ceilToDanishInterval(Date.now(), standardIntervalMinutes);
    const newEnd = danishPartsPlusMinutes(start, effectiveDurationMinutes);
    setStartDate(start.date);
    setStartTime(start.time);
    setEndDate(newEnd.date);
    setEndTime(newEnd.time);
  }, [editing, standardIntervalMinutes]);

  /**
   * Commits a new start date/time. Rejects anything in the past (snapping
   * back to "now", rounded up to the next "Standard interval" boundary)
   * instead of accepting it. When `syncEndDate` is true (date input changed),
   * the end date follows the start date; when the resulting end time would
   * no longer be after the new start time on the same day, it's bumped
   * forward by 30 minutes (rolling the end date forward too if that bump
   * crosses midnight).
   */
  const applyStartDateTime = (candidateDate: string, candidateTime: string, syncEndDate: boolean) => {
    // A cleared date field (iOS "Nulstil", or deleting the value) is ignored,
    // so the field snaps back to its date: an empty date can't become a
    // time, and used to make "Find ledigt køretøj" throw silently (code
    // review M19).
    if (!candidateDate || !candidateTime) return;
    let date = candidateDate;
    let time = candidateTime;

    if (danishPartsToUtcMs({ date, time }) < Date.now()) {
      const current = ceilToDanishInterval(Date.now(), effectiveIntervalMinutes);
      date = current.date;
      time = current.time;
      triggerWarning("start");
    }

    setStartDate(date);
    setStartTime(time);

    const effectiveEndDate = syncEndDate ? date : endDate;
    if (syncEndDate) {
      setEndDate(date);
    }
    if (effectiveEndDate === date && endTime <= time) {
      const bumped = addMinutes(time, 30);
      setEndTime(bumped.time);
      if (bumped.daysAdded > 0) {
        setEndDate(addDaysToDate(date, bumped.daysAdded));
      }
    }
  };

  /** Commits a new end date/time. If it would land at or before the current start, corrects it to start + 30 minutes (rolling the date forward if that crosses midnight) and shows a warning, instead of accepting an invalid/zero-duration reservation. */
  const applyEndDateTime = (candidateDate: string, candidateTime: string) => {
    // Same as applyStartDateTime: a cleared date field is ignored (code review M19).
    if (!candidateDate || !candidateTime) return;
    let date = candidateDate;
    let time = candidateTime;

    if (danishPartsToUtcMs({ date, time }) <= danishPartsToUtcMs({ date: startDate, time: startTime })) {
      const bumped = addMinutes(startTime, 30);
      date = bumped.daysAdded > 0 ? addDaysToDate(startDate, bumped.daysAdded) : startDate;
      time = bumped.time;
      triggerWarning("end");
    }

    setEndDate(date);
    setEndTime(time);
  };

  /**
   * Locks Start to the current moment (disabling its fields) when the "Nu"
   * button is pressed on, or just re-enables editing (leaving the last value
   * in place) when pressed off. Doesn't go through applyStartDateTime: that
   * function rejects "past" candidates and rounds up to the next quarter
   * hour, but a value computed from the current moment would almost always
   * be judged already in the past by the time the comparison runs a moment
   * later — rounding it up instead of keeping the exact current moment "Nu"
   * is supposed to mean.
   */
  const handleNowToggle = (nowActive: boolean) => {
    setStartIsNow(nowActive);
    if (!nowActive) return;

    const current = utcMsToDanishParts(Date.now());
    const endMoment = danishPartsPlusMinutes(current, effectiveDurationMinutes);

    setStartDate(current.date);
    setStartTime(current.time);
    // Matches the page's own initial default (now -> now+3h) — un-ignores
    // End if it was ignored, since "Nu" is establishing a fresh, concrete
    // booking window.
    setEndIgnored(false);
    setEndDate(endMoment.date);
    setEndTime(endMoment.time);
  };

  /**
   * Clears End and swaps its date/time inputs for an "Ingen slutdato" label
   * when turned on, or restores whatever End held right before it was
   * turned on. Unlike "Nu", there's no live value to keep computing while
   * ignored — an ignored End just stays empty until turned back off.
   * Turning it on requires Tillad_reservation_uden_sluttidspunkt (admins
   * always may) — otherwise shows a warning instead, matching the
   * start/end warnings above rather than just disabling the button.
   */
  const handleEndIgnoreToggle = () => {
    if (endIgnored) {
      const restored = ignoredEndRef.current;
      if (restored) {
        setEndDate(restored.date);
        setEndTime(restored.time);
      }
      setEndIgnored(false);
      return;
    }

    if (dropInBrugerLabel !== null) {
      triggerWarning("endRequired");
      return;
    }

    if (!canIgnoreEnd) {
      triggerWarning("endBlocked");
      return;
    }

    ignoredEndRef.current = { date: endDate, time: endTime };
    setEndDate("");
    setEndTime("");
    setEndIgnored(true);
  };

  /**
   * {start, end, brugerLabel} freshly computed from the current form state —
   * shared by handleFindAvailable/handleUpdateSameVehicle so neither can
   * submit a stale value. Recomputed fresh on each call (not read from
   * possibly-stale state) so a delay between checking "Nu" and pressing the
   * button can't submit a start time that's already slipped into the past.
   * An ignored End means "no end constraint" — null rather than a malformed
   * "T:00" string, matching how AvailablePage/bookings.ts already treat a
   * null start/end as unbounded (see isVehicleAvailable). bruger is a
   * user_id now — brugerLabel resolves a display-ready email alongside it,
   * so AvailablePage/ConfirmPage never need a fresh lookup just to show who
   * the booking is for.
   */
  const currentPeriod = () => {
    // The only place the form's Danish date/time leaves this page — converted
    // to real UTC instants here (lib/time.ts), which is what AvailablePage/
    // ConfirmPage compare against and ConfirmPage writes to the DB.
    const current = utcMsToDanishParts(Date.now());
    const start = startIsNow
      ? danishLocalToUtcIso(current.date, current.time)
      : danishLocalToUtcIso(startDate, startTime);
    const end = endIgnored ? null : danishLocalToUtcIso(endDate, endTime);
    const selectedUser = departmentUsers.find((u) => u.user_id === bruger);
    const brugerLabel = dropInBrugerLabel !== null
      ? dropInBrugerLabel
      : isAdmin
        ? ((useUserIdent ? selectedUser?.user_ident : undefined) || selectedUser?.email) ?? editing?.userLabel ?? ""
        : ((useUserIdent && profile?.user_ident) || profile?.email || session?.user.email) ?? "";
    return { start, end, brugerLabel };
  };

  /** Display-ready "Kunde/afdeling" label matching the resolved departmentId below — the picked department's own "Kunde / Afdeling" for a sysadm, or the viewer's own afdeling (with costumerName, when set) for every other role. Same "Kunde / Afdeling" (space-slash-space) format as the title-bar filter popup's Kunde/Afdeling dropdowns and this page's own Kunde/afdeling select just below — not PageHeader's OTHER, no-space "Afdeling:" summary line convention. Resolved here (not re-fetched on ConfirmPage) same as brugerLabel above — passed through router state all the way to ConfirmPage, which shows it as a final, read-only "security check" row before the booking is actually written. */
  const departmentLabel = isSysadm
    ? (() => {
        const selected = departmentOptions.find((d) => d.department_id === selectedDepartmentId);
        return selected ? (selected.costumerName ? `${selected.costumerName} / ${selected.name}` : selected.name) : "";
      })()
    : costumerName
      ? `${costumerName} / ${afdeling ?? ""}`
      : (afdeling ?? "");

  /** Not editing: the plain "Find ledigt køretøj" flow. When editing, "Skift køretøj" reuses this same helper — the only difference is which fields (editingBookingId/editingVehicleId) get carried along, so AvailablePage can exclude this booking's own slot from the conflict check and let its current vehicle bypass the department filter. Nothing is deleted here — the row is only ever changed by ConfirmPage's own update on confirm. departmentId is the RESOLVED target department — the "Kunde/afdeling" pick for a sysadm (validated below, required), or just afdelingId unchanged for every other role — carried all the way through AvailablePage (which scopes its own vehicle list to it) to ConfirmPage (which writes it as the booking's department_id). departmentLabel is its display-ready counterpart, for ConfirmPage's read-only summary row. */
  const handleFindAvailable = () => {
    const { start, end, brugerLabel } = currentPeriod();
    // With "Nu", Start is the moment of pressing the button, so a Slut set a
    // while ago can now lie before it — which used to reach the database and
    // come back as a raw Postgres error (code review 2026-12-27, L8).
    if (end !== null && toUtcMs(end) <= toUtcMs(start)) {
      triggerWarning("end");
      return;
    }

    // Snapshot the current form into THIS page's own history entry
    // (replace, not push — no extra entry added) right before navigating
    // away, so a browser back-navigation from AvailablePage lands on a
    // "/reservation" entry that still has what was typed — see
    // ReservationFormSnapshot's own doc comment. Preserves `editing` (and
    // anything else already on this entry's state) rather than clobbering it.
    const snapshot: ReservationFormSnapshot = {
      selectedDepartmentId,
      bruger,
      anvendelseOption,
      anvendelseCustom,
      startDate,
      startTime,
      endDate,
      endTime,
      startIsNow,
      endIgnored,
    };
    navigate(location.pathname, {
      replace: true,
      state: { ...(location.state as Record<string, unknown> | null), formSnapshot: snapshot },
    });

    // withCurrentScope: Ledige køretøjer (and Bekræft after it) work in this
    // page's department (lib/pageScope.ts).
    navigate("/available", {
      state: withCurrentScope({
        user: bruger,
        userLabel: brugerLabel,
        use: anvendelse,
        start,
        end,
        editingBookingId: editing?.bookingId,
        editingVehicleId: editing?.vehicleId,
        departmentId: bookingDepartmentId,
        departmentLabel,
        dropInGuestKey: dropInGuestKeyOf(location.state) ?? undefined,
        editingIsGuest: editing?.isGuest || undefined,
        // A new id each time: ConfirmPage marks it done once saved, so Back
        // can't confirm the same pass twice (lib/reservationFlow.ts, L8).
        reservationFlowId: newReservationFlowId(),
      }),
    });
  };

  /** "Fortryd": abandons the edit with no DB changes (nothing was deleted in this path) and returns to the booking's own detail page. */
  const handleCancelEdit = () => {
    if (!editing) return;
    navigate(`/booking-details/${editing.bookingId}`);
  };

  // A receptionist may only make or edit drop-in reservations — reaching this
  // page any other way (a bookmark, typing the URL) sends them to the guest
  // form instead. The DB refuses such a booking anyway (receptionist_role_add.sql).
  // A drop-in flow whose guest details are gone from memory (the page was
  // reloaded — they are never kept in history, code review M22) starts over
  // on the guest form rather than carrying on as an ordinary booking.
  if (isLostDropInFlow(location.state)) {
    return <Navigate to="/drop-in" replace />;
  }
  if (isReceptionist(profile?.role) && dropInBrugerLabel === null) {
    return <Navigate to="/drop-in" replace />;
  }

  /** Whether Start/Slut are complete: a date and time for Start (unless "Nu", which supplies its own), and for Slut unless "Uden slut". The safety net behind applyStartDateTime's/applyEndDateTime's empty-input guard (code review M19). */
  const periodComplete = (startIsNow || Boolean(startDate && startTime)) && (endIgnored || Boolean(endDate && endTime));
  /** Whether the footer's main button is usable: a Bruger (or the drop-in guest), an Anvendelse, a complete Start/Slut, and for a sysadm a Kunde/afdeling. */
  const canContinue =
    (Boolean(bruger) || dropInBrugerLabel !== null) && Boolean(anvendelse.trim()) && periodComplete && (!isSysadm || Boolean(selectedDepartmentId));

  return (
    <PageShell>
      <PageHeader
        title={editing ? "Rediger reservation" : dropInGuest ? "Drop-in reservation" : "Opret reservation"}
        // A sysadm picks Kunde/afdeling in the form below instead; an edit
        // stays in the booking's own department (see the effect above).
        departmentPicker={isSysadm || editing ? undefined : {}}
      />

      {/* Reservationsdetaljer look without the map (user request 2026-12-23): SheetPanel = the white panel with the main button pinned at the bottom. Two cards: who and why (Reservation), and when (Tidspunkt). */}
      <SheetPanel
        footer={
          editing ? (
            <div className="grid grid-cols-2 gap-[10px]">
              <Button pill type="button" onClick={handleCancelEdit}>
                Fortryd
              </Button>
              <Button pill variant="primary" type="button" onClick={handleFindAvailable} disabled={!canContinue}>
                Bekræft/skift køretøj
              </Button>
            </div>
          ) : (
            <Button pill variant="primary" type="button" onClick={handleFindAvailable} disabled={!canContinue} className="w-full">
              Find ledigt køretøj
            </Button>
          )
        }
      >
        <TileCard title="Reservation" note="Alle felter skal udfyldes" icon={<BriefcaseIcon />}>
          {isSysadm && (
            // sysadm-only: a sysadm has no department of their own, so this booking's department must be picked before AvailablePage can show a scoped vehicle list.
            <StackedField label="Kunde/afdeling">
              <select
                value={selectedDepartmentId}
                onChange={(e) => {
                  // Clears the Bruger pick too: the previously selected user may not belong to the newly chosen department (departmentUsers is scoped to it).
                  setSelectedDepartmentId(e.target.value);
                  setBruger("");
                }}
                className={STACKED_INPUT_CLASS}
              >
                <option value="">Vælg kunde/afdeling</option>
                {departmentOptions.map((department) => (
                  <option key={department.department_id} value={department.department_id}>
                    {department.costumerName ? `${department.costumerName} / ${department.name}` : department.name}
                  </option>
                ))}
              </select>
            </StackedField>
          )}
          <StackedField label="Bruger">
            {dropInBrugerLabel !== null ? (
              <input type="text" value={dropInBrugerLabel} disabled readOnly className={STACKED_INPUT_CLASS} />
            ) : isAdmin ? (
              <select value={bruger} onChange={(e) => setBruger(e.target.value)} disabled={isSysadm && !selectedDepartmentId} className={STACKED_INPUT_CLASS}>
                <option value="">{isSysadm && !selectedDepartmentId ? "Vælg kunde/afdeling først" : "Vælg bruger"}</option>
                {departmentUsers.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {useUserIdent ? u.user_ident || u.email : u.email}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={(useUserIdent && profile?.user_ident) || profile?.email || session?.user.email || ""}
                disabled
                readOnly
                className={STACKED_INPUT_CLASS}
              />
            )}
          </StackedField>
          {/* Anvendelse: ONE field (user request 2026-12-23; it used to add a second "Angiv årsag" field). The dropdown of the department's options; picking "Andet" turns this same field into a text box for the user's own wording (focused straight away), and the ">" button at the text box's right end goes back to the dropdown. The stored value is unchanged: the option, or the typed text. */}
          <StackedField label="Anvendelse">
            {anvendelseOption === ANDET_VALUE ? (
              // pr-11 keeps typed text clear of the ">" button.
              <div className="relative">
                <input
                  ref={(el) => {
                    if (el && focusAnvendelseText.current) {
                      el.focus();
                      focusAnvendelseText.current = false;
                    }
                  }}
                  type="text"
                  required
                  aria-required="true"
                  placeholder="Skriv anvendelse"
                  value={anvendelseCustom}
                  onChange={(e) => setAnvendelseCustom(e.target.value)}
                  className={`${STACKED_INPUT_CLASS} pr-11`}
                />
                <button
                  type="button"
                  onClick={() => setAnvendelseOption("")}
                  aria-label="Vælg anvendelse fra listen"
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-brand-500"
                >
                  <ChevronRightIcon className="h-5 w-5" />
                </button>
              </div>
            ) : (
              // appearance-none hides the browser's own arrow; our "v" sits in the same 44 px slot as the ">" button above, so the two modes line up.
              <div className="relative">
                <select
                  required
                  aria-required="true"
                  value={anvendelseOption}
                  onChange={(e) => {
                    if (e.target.value === ANDET_VALUE) focusAnvendelseText.current = true;
                    setAnvendelseOption(e.target.value);
                  }}
                  className={`${STACKED_INPUT_CLASS} appearance-none pr-11`}
                >
                  <option value="">Vælg anvendelse</option>
                  {anvendelseOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
                <span className="pointer-events-none absolute inset-y-0 right-0 flex w-11 items-center justify-center text-brand-500">
                  <ChevronDownIcon className="h-5 w-5" />
                </span>
              </div>
            )}
          </StackedField>
        </TileCard>

        <TileCard title="Tidspunkt" icon={<ClockIcon />}>
          {/* Start: "Nu" chip (start right now; date/time then locked) in the label row, then date + time. */}
          <div className="relative flex flex-col gap-1">
            <div className="flex min-h-7 items-center justify-between gap-2">
              <span className="text-xs text-brand-500">Start</span>
              <ToggleChip pressed={startIsNow} onClick={() => handleNowToggle(!startIsNow)}>
                Nu
              </ToggleChip>
            </div>
            <div className="grid grid-cols-[1fr_7rem] gap-2">
              <input
                type="date"
                aria-label="Startdato"
                value={startDate}
                disabled={startIsNow}
                onChange={(e) => applyStartDateTime(e.target.value, startTime, true)}
                className={STACKED_INPUT_CLASS}
              />
              <TimeSelect value={startTime} options={timeOptions} onChange={(t) => applyStartDateTime(startDate, t, false)} disabled={startIsNow} />
            </div>
            <InlinePopup visible={warningKey === "start"} message="Start kan ikke være før nu" variant="warning" />
          </div>
          {/* Slut: "Uden slut" chip (an open-ended booking) in the label row, then date + time, or "Ingen slutdato". */}
          <div className="relative flex flex-col gap-1">
            <div className="flex min-h-7 items-center justify-between gap-2">
              <span className="text-xs text-brand-500">Slut</span>
              {/* No "Uden slut" for a drop-in (user request 2026-12-23): a drop-in must always end, since the guest's link window is derived from it. */}
              {!dropInGuest && (
                <ToggleChip pressed={endIgnored} onClick={handleEndIgnoreToggle}>
                  Uden slut
                </ToggleChip>
              )}
            </div>
            {endIgnored ? (
              <div className="flex min-h-11 items-center rounded-[10px] border border-brand-200 bg-brand-100 px-3 text-sm text-brand-600 italic">Ingen slutdato</div>
            ) : (
              <div className="grid grid-cols-[1fr_7rem] gap-2">
                <input type="date" aria-label="Slutdato" value={endDate} onChange={(e) => applyEndDateTime(e.target.value, endTime)} className={STACKED_INPUT_CLASS} />
                <TimeSelect
                  value={endTime}
                  options={timeOptions.filter((t) => startDate !== endDate || t > startTime)}
                  onChange={(t) => applyEndDateTime(endDate, t)}
                />
              </div>
            )}
            <InlinePopup visible={warningKey === "end"} message="Slut kan ikke være før Start" variant="warning" />
            <InlinePopup visible={warningKey === "endRequired"} message="En drop-in reservation skal have en sluttid" variant="warning" />
            <InlinePopup visible={warningKey === "endBlocked"} message="Du har ikke tilladelse til reservationer uden sluttid" variant="warning" />
          </div>
        </TileCard>

        {error && <p className="text-sm text-red-700">{error}</p>}
      </SheetPanel>
    </PageShell>
  );
}

/**
 * A small on/off chip in a field's label row ("Nu", "Uden slut"): grey
 * outline when off, filled brand-600 when on. 28 px tall, with a 44 px tap
 * area (tap-target-44, UI rules). Replaces the unlabelled clock/crossed-circle
 * icon buttons (2026-12-23), so the choice is readable without guessing.
 */
function ToggleChip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`tap-target-44 rounded-full border px-3 py-1 text-xs font-semibold transition ${
        pressed ? "border-brand-600 bg-brand-600 text-white" : "border-brand-200 bg-white text-brand-700 hover:bg-brand-50"
      }`}
    >
      {children}
    </button>
  );
}
