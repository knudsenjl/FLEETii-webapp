// Netlify Function: creates a new FLEETii user. Creates the Supabase Auth
// account directly with a random, per-user temporary password
// (_shared/userAccount.ts's generateTemporaryPassword — never a shared one;
// see its doc comment) and marks it as needing a real password (app_metadata.must_change_password),
// rather than using Supabase's own invite/confirmation email — that proved
// unreliable in practice (rate limits on the default mailer, persistent
// unexplained failures with a custom SMTP relay), and account creation
// shouldn't depend on email working at all: the account is fully usable
// (login, bookings, etc.) the moment this function returns, regardless of
// whether the welcome email below actually gets delivered. That email is
// this app's own notification (via _shared/mailer.ts, not Supabase's
// built-in one) telling the person their account exists and how to log in;
// its failure is logged but does not fail the request or roll anything
// back, since the account itself is already fully created by that point.
// The user sets their own real password on first login, via
// SetPasswordPage.tsx (see netlify/functions/complete-password-change.mts
// for how that flag gets cleared). Also upserts a matching `user_profiles`
// row, using the service-role key — which bypasses RLS entirely, so the
// requireAdmin() check below is this function's actual authorization
// boundary (RLS's INSERT policy on `user_profiles` is deliberately absent,
// precisely because writes are meant to only ever happen here). Reached
// from UserDetailsPage.tsx.
import { asNormalizedNumberString, asTrimmedString } from "../../src/lib/requestValidation.js";
import { getAdminClient } from "./_shared/adminClient.js";
import { findRequestedDepartment, OUTSIDE_OWN_DEPARTMENTS_ERROR, findOwnDepartmentIds } from "./_shared/departmentLookup.js";
import { isSysadmRole, requireAdmin } from "./_shared/serverAuth.js";
import { sendMail } from "./_shared/mailer.js";
import {
  buildWelcomeEmailHtml,
  createAuthUserWithRetry,
  generateTemporaryPassword,
  isAllowedRole,
  isUsableErrorMessage,
  welcomeManualLinks,
} from "./_shared/userAccount.js";
import { json } from "./_shared/http.js";
import { siteUrl } from "./_shared/siteUrl.js";
import { withErrorReporting } from "./_shared/errorReport.js";

type CreateUserBody = {
  email?: string;
  full_name?: string | null;
  phone?: string | null;
  /** Company-wide "Bruger-ID" identifier (see supabase/applied/user_profiles_add_user_ident.sql) — optional. */
  user_ident?: string | null;
  /** Home department NAME — kept for older clients; departmentId is preferred (names are only unique per costumer). */
  department?: string | null;
  /** Home department id — preferred over `department` when present. */
  departmentId?: string | null;
  role?: string;
};

/**
 * POST { email, full_name?, phone?, department?, role? } as an
 * authenticated admin. Validates the caller (requireAdmin), the email, the
 * role (must be "user"/"admin", default "user"), and that the requested
 * department matches the caller's own, creates the auth user with a
 * random temporary password, upserts their profile, and rolls back the
 * created account if the profile write fails so the email doesn't end up
 * permanently "stuck".
 *
 * Role "sysadm" (user decision 2026-10-05, DepartmentPage.tsx's own
 * "Systemadministratorer" table's "+"): accepted ONLY when the caller is
 * themselves a sysadm — anyone else gets 403. A new sysadm gets no
 * department, no costumer and no user_departments grant (a sysadm has no
 * home department; those columns are only their leftover scope pointer from the retired Data Filter), and
 * any department sent along is ignored.
 */
const functionHandler = async (req: Request) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authResult = await requireAdmin(req);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }

  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) {
    return json({ error: adminClientResult.error }, adminClientResult.status);
  }
  const { admin } = adminClientResult;

  let body: CreateUserBody;
  try {
    body = (await req.json()) as CreateUserBody;
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }

  const email = asTrimmedString(body.email);
  if (!email) {
    return json({ error: "E-mail er påkrævet." }, 400);
  }

  const rawRole = asTrimmedString(body.role) || "user";
  // "sysadm" passes this first check for everyone, and is then restricted to
  // sysadm callers below, once the caller's own role is known.
  const creatingSysadm = isSysadmRole(rawRole);
  if (!creatingSysadm && !isAllowedRole(rawRole)) {
    return json({ error: 'Rolle skal være "user", "admin" eller "receptionist".' }, 400);
  }
  const role = creatingSysadm ? ("sysadm" as const) : (rawRole as "user" | "admin" | "receptionist");

  // An admin may only create users within their own costumer — mirrors
  // update-user.mts's identical check (broadened from an earlier, stricter
  // "own department only" check once UserDetailsPage's department dropdown
  // itself became costumer-scoped, listing every department under the
  // caller's costumer, not just their own — the stricter check would have
  // rejected picking any other department in the same costumer). Service-
  // role bypasses RLS entirely, so without this, any admin could create an
  // account in any other costumer's department by hand-crafting a request.
  // body.department is a department NAME (from UserDetailsPage's dropdown,
  // which is name-based) — resolved to its department_id/costumer_id here
  // since user_profiles now stores the uuid, not the name (see
  // supabase/applied/user_profiles_department_to_department_id.sql).
  const requestedDepartmentName = asTrimmedString(body.department) || null;
  const { data: caller } = await admin
    .from("user_profiles")
    .select("costumer_id, department_id, role")
    .eq("user_id", authResult.userId)
    .maybeSingle<{ costumer_id: string | null; department_id: string | null; role: string }>();

  // A sysadm isn't scoped to one costumer — same platform-wide
  // exception as department_settings/user_departments' own RLS policies
  // (see supabase/applied/department_settings_allow_fleetii_admin.sql) —
  // they just need the requested department to actually exist.
  const isSysadm = isSysadmRole(caller?.role);

  // Only a sysadm may create another sysadm — the service-role client below
  // bypasses RLS entirely, so this check is the whole authorization boundary
  // for it.
  if (creatingSysadm && !isSysadm) {
    return json({ error: "Kun en sysadm kan oprette en sysadm." }, 403);
  }

  // By id when the client sends one (UserDetailsPage.tsx does); a bare name
  // is scoped to the caller's own costumer, since department names are only
  // unique per costumer — see findRequestedDepartment.
  // Skipped entirely for a new sysadm: they get no department at all, so
  // whatever the request carried is ignored rather than looked up.
  const { department: requestedDepartmentRow, error: requestedDepartmentError } = creatingSysadm
    ? { department: null, error: null }
    : await findRequestedDepartment(admin, {
        departmentId: asTrimmedString(body.departmentId) || null,
        departmentName: requestedDepartmentName,
        costumerId: isSysadm ? null : (caller?.costumer_id ?? null),
      });
  if (requestedDepartmentError) {
    console.error("[create-user] departments lookup failed:", requestedDepartmentError);
  }
  const requestedDepartmentId = requestedDepartmentRow?.department_id ?? null;
  if (creatingSysadm) {
    // No department to validate.
  } else if (isSysadm) {
    if (!requestedDepartmentRow) {
      return json({ error: "Ugyldig afdeling." }, 400);
    }
  } else if (!caller?.costumer_id || requestedDepartmentRow?.costumer_id !== caller.costumer_id) {
    return json({ error: "Du kan kun oprette brugere hos din egen kunde." }, 403);
  } else {
    // And only in one of the admin's own departments (Hjemmeafdeling +
    // grants), the same rule as RLS's can_access_department (code review
    // 2026-12-27, M1) — not any department of the costumer.
    const ownDepartments = await findOwnDepartmentIds(admin, { userId: authResult.userId, departmentId: caller.department_id });
    if (!requestedDepartmentId || !ownDepartments.has(requestedDepartmentId)) {
      return json({ error: OUTSIDE_OWN_DEPARTMENTS_ERROR }, 403);
    }
  }

  // AuthRetryableFetchError-aware retry (dropped/incomplete HTTP response
  // talking to the Auth API, not a real rejection like "already
  // registered") — see createAuthUserWithRetry's own doc comment.
  const temporaryPassword = generateTemporaryPassword();
  const { data: created, error: createError } = await createAuthUserWithRetry(
    admin,
    { email, password: temporaryPassword },
    "create-user",
  );

  if (createError || !created?.user) {
    console.error("[create-user] createUser failed:", createError);
    const message = isUsableErrorMessage(createError?.message)
      ? createError.message
      : "Kunne ikke oprette bruger efter flere forsøg. Tjek Supabase-projektets Authentication-log for detaljer.";
    return json({ error: message }, 400);
  }

  // Upsert rather than update: covers both the case where a DB trigger
  // already created the user_profiles row from auth.users, and the case
  // where it didn't (that trigger, handle_new_user(), doesn't set
  // costumer_id/department_id at all — see
  // supabase/applied/fix_handle_new_user_department_column.sql — so this
  // upsert is what actually populates them for a new user).
  const { error: profileError } = await admin.from("user_profiles").upsert({
    user_id: created.user.id,
    email,
    full_name: body.full_name ?? null,
    phone: asNormalizedNumberString(body.phone) || null,
    user_ident: asTrimmedString(body.user_ident) || null,
    department_id: requestedDepartmentId,
    // The requested department's own costumer_id is authoritative (matters
    // for a sysadm, whose own costumer_id — if they even have one —
    // may differ from the department they're assigning); falls back to the
    // caller's own only if somehow no department resolved. Always null for
    // a new sysadm — the calling sysadm's own costumer_id is just their Data
    // Filter pointer, never something to copy onto someone else.
    costumer_id: creatingSysadm ? null : (requestedDepartmentRow?.costumer_id ?? caller?.costumer_id ?? null),
    role,
  });

  if (profileError) {
    // Roll back the created account so the email isn't permanently stuck
    // as "already registered" with no matching profile and no way to retry.
    const { error: rollbackError } = await admin.auth.admin.deleteUser(created.user.id);
    if (rollbackError) {
      console.error("[create-user] rollback of created user failed:", rollbackError);
    }
    return json({ error: profileError.message }, 400);
  }

  // The home department is always one of the user's granted departments —
  // bulk-import-users.mts already did this, but this path relied on
  // UserDetailsPage adding it afterwards from the browser, so any other
  // caller (or a failed follow-up request) left a user with no grants at
  // all (code review 2026-09-26). Upsert-ignore, since UserDetailsPage still
  // adds its grants (possibly including this one) right after.
  if (requestedDepartmentId) {
    const { error: grantError } = await admin
      .from("user_departments")
      .upsert(
        { user_id: created.user.id, department_id: requestedDepartmentId },
        { onConflict: "user_id,department_id", ignoreDuplicates: true },
      );
    if (grantError) {
      console.error("[create-user] home-department grant failed (account was still created):", grantError);
    }
  }

  // Best-effort: the account is already fully created and usable at this
  // point, so a failed welcome email is logged, not surfaced as a request
  // failure — the admin still sees it via emailSent below and can pass the
  // credentials on some other way.
  const loginUrl = siteUrl();
  const emailResult = await sendMail({
    to: email,
    subject: "Din FLEETii-konto er oprettet",
    // Manuals by role (user: Bruger; admin: + Administrator; sysadm: all three; receptionist: Receptionist) — see welcomeManualLinks.
    html: buildWelcomeEmailHtml({ role, email, password: temporaryPassword, loginUrl, manuals: welcomeManualLinks(role, loginUrl) }),
  });
  if (!emailResult.ok) {
    console.error("[create-user] welcome email failed to send (account was still created):", emailResult.error);
  }

  return json({ id: created.user.id, emailSent: emailResult.ok }, 200);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("create-user", functionHandler);
