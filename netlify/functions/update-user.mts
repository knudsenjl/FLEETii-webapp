// Netlify Function: updates an existing FLEETii user's profile fields
// (name/phone/department/role) and, if changed, their login email — the
// real update path UserDetailsPage.tsx's "Opdater bruger" never had before
// (its former KNOWN LIMITATION: the button only ever set pendingAction
// "close", the same no-op as "Fortryd"). Uses the service-role key, which
// bypasses RLS entirely — user_profiles has no admin-can-update-other-users
// policy, deliberately, matching create-user.mts/delete-user.mts's approach
// of doing all writes server-side — so requireAdmin() plus the costumer
// check below is this function's actual authorization boundary.
import { asNormalizedNumberString, asTrimmedString, asUuid } from "../../src/lib/requestValidation.js";
import { findDepartmentsWithoutOtherAdmin, lastAdminMessage } from "../../src/lib/adminCoverage.js";
import { getAdminClient } from "./_shared/adminClient.js";
import { OUTSIDE_OWN_DEPARTMENTS_ERROR, findOwnDepartmentIds, findRequestedDepartment } from "./_shared/departmentLookup.js";
import { isAnyAdminRole, isSysadmRole, requireAdmin } from "./_shared/serverAuth.js";
import { isAllowedRole } from "./_shared/userAccount.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";

type UpdateUserBody = {
  userId?: string;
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
 * POST { userId, email, full_name?, phone?, department?, role? } as an
 * authenticated admin. Both the caller and the target user must belong to
 * the same costumer (matching UserDetailsPage's costumer-scoped department
 * dropdown — see supabase/applied/departments_select_policy.sql's follow-up
 * scoping — rather than requiring the caller's exact own department, so an
 * admin can also move a user between departments within their own
 * costumer). The requested department must belong to that same costumer
 * too, so a hand-crafted request can't reassign a user into a different
 * costumer's department.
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

  let body: UpdateUserBody;
  try {
    body = (await req.json()) as UpdateUserBody;
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }

  const targetUserId = asUuid(body.userId);
  if (!targetUserId) {
    return json({ error: "userId er påkrævet." }, 400);
  }

  const email = asTrimmedString(body.email);
  if (!email) {
    return json({ error: "E-mail er påkrævet." }, 400);
  }


  const requestedDepartmentName = asTrimmedString(body.department) || null;
  const requestedDepartmentIdParam = asTrimmedString(body.departmentId) || null;
  const [{ data: caller }, { data: target }] = await Promise.all([
    admin
      .from("user_profiles")
      .select("costumer_id, department_id, role")
      .eq("user_id", authResult.userId)
      .maybeSingle<{ costumer_id: string | null; department_id: string | null; role: string }>(),
    admin
      .from("user_profiles")
      .select("costumer_id, department_id, role, email")
      .eq("user_id", targetUserId)
      .maybeSingle<{ costumer_id: string | null; department_id: string | null; role: string; email: string | null }>(),
  ]);

  if (!target) {
    return json({ error: "Brugeren findes ikke." }, 404);
  }
  // A sysadm isn't scoped to one costumer — same platform-wide
  // exception as department_settings/user_departments' own RLS policies
  // (see supabase/applied/department_settings_allow_fleetii_admin.sql).
  const isSysadm = isSysadmRole(caller?.role);

  // By id when the client sends one (UserDetailsPage.tsx does); a bare name
  // is scoped to the relevant costumer, since department names are only
  // unique per costumer — see findRequestedDepartment.
  const { department: requestedDepartmentRow, error: requestedDepartmentError } = await findRequestedDepartment(admin, {
    departmentId: requestedDepartmentIdParam,
    departmentName: requestedDepartmentName,
    costumerId: isSysadm ? target.costumer_id : (caller?.costumer_id ?? null),
  });
  if (requestedDepartmentError) {
    console.error("[update-user] departments lookup failed:", requestedDepartmentError);
  }
  const departmentRequested = Boolean(requestedDepartmentIdParam || requestedDepartmentName);

  // Role: an omitted role keeps the target's current one (it used to default
  // to "user", silently demoting an admin on any request without it). Any
  // value equal to the current role is accepted as "unchanged" — including
  // "sysadm", so a sysadm's own name/phone can be saved (the form sends the
  // role it shows, and "sysadm" used to be rejected outright). An actual
  // CHANGE may only be to "user", "admin" or "receptionist": nobody can be promoted to
  // sysadm here (code review 2026-09-26).
  const role = asTrimmedString(body.role) || target.role;
  if (role !== target.role && !isAllowedRole(role)) {
    return json({ error: 'Rolle skal være "user", "admin" eller "receptionist".' }, 400);
  }
  // A regular admin must never be able to touch a sysadm's account —
  // in particular never change their login email (see the updateUserById
  // call below) — regardless of whether the costumer-scoping check below
  // would otherwise pass. It normally wouldn't (a sysadm has no
  // costumer of their own), EXCEPT if a leftover scope pointer from
  // the retired Data Filter still sets their costumer_id to a regular
  // admin's own, which would otherwise let
  // that admin pass the check below and take over the platform admin's
  // account (change their email, then reset the password). Checked before
  // any mutation, including the email/role change further down.
  if (!isSysadm && isSysadmRole(target.role)) {
    return json({ error: "Du kan ikke opdatere en sysadm." }, 403);
  }
  if (!isSysadm) {
    if (!caller?.costumer_id || caller.costumer_id !== target.costumer_id) {
      return json({ error: "Du kan kun opdatere brugere hos din egen kunde." }, 403);
    }
    if (departmentRequested && requestedDepartmentRow?.costumer_id !== caller.costumer_id) {
      return json({ error: "Ugyldig afdeling." }, 400);
    }
    // Same rule as RLS's can_access_department (code review 2026-12-27, M1):
    // a regular admin edits only users whose Hjemmeafdeling is one of the
    // admin's own departments (Hjemmeafdeling + grants), and can only move
    // them to one of those. Their own profile always counts. Before, any
    // admin could edit any user of the costumer — including changing another
    // department's admin's login email and then resetting their password.
    const ownDepartments = await findOwnDepartmentIds(admin, { userId: authResult.userId, departmentId: caller.department_id });
    const isSelf = targetUserId === authResult.userId;
    if (!isSelf && !(target.department_id && ownDepartments.has(target.department_id))) {
      return json({ error: OUTSIDE_OWN_DEPARTMENTS_ERROR }, 403);
    }
    if (departmentRequested && requestedDepartmentRow && requestedDepartmentRow.department_id !== target.department_id && !ownDepartments.has(requestedDepartmentRow.department_id)) {
      return json({ error: OUTSIDE_OWN_DEPARTMENTS_ERROR }, 403);
    }
  } else if (departmentRequested && !requestedDepartmentRow) {
    return json({ error: "Ugyldig afdeling." }, 400);
  }
  const requestedDepartmentId = requestedDepartmentRow?.department_id ?? null;

  // Refuse to demote the last remaining non-archived admin in a department,
  // or the last remaining "sysadm" platform-wide, out of that role —
  // same "no one left to manage users" hole delete-user.mts already guards
  // against for archiving, and role changes go through this endpoint too.
  // Only ever fires as a demotion AWAY from "sysadm", never a
  // reassignment INTO it — the role check above never lets a change land on
  // "sysadm". Excludes already-archived holders from the count,
  // same reasoning as delete-user.mts.
  //
  // Runs BEFORE the login-email change below (code review M20): a 409 here
  // used to arrive after auth.users already had the new email, leaving it
  // out of sync with user_profiles.email.
  if (isAnyAdminRole(target.role) && target.role !== role) {
    if (isSysadmRole(target.role)) {
      const { count: otherAdminCount, error: countError } = await admin
        .from("user_profiles")
        .select("user_id", { count: "exact", head: true })
        .eq("role", target.role)
        .is("deleted_at", null)
        .neq("user_id", targetUserId);
      if (countError) {
        return json({ error: countError.message }, 500);
      }
      if (!otherAdminCount) {
        return json({ error: "Kan ikke ændre rollen for den sidste systemadministrator." }, 409);
      }
    } else {
      // An admin counts for their home department and their grants (src/lib/adminCoverage.ts).
      const coverage = await findDepartmentsWithoutOtherAdmin(admin, { userId: targetUserId, homeDepartmentId: target.department_id });
      if (!coverage.ok) {
        return json({ error: coverage.error }, 500);
      }
      if (coverage.uncovered.length > 0) {
        return json({ error: lastAdminMessage("ændre rollen for", coverage.uncovered) }, 409);
      }
    }
  }

  // Only touch auth.users' email if it actually changed — updateUserById
  // still costs an Auth API call (and can still fail, e.g. the new address
  // is already taken by a different account) even when nothing changed, so
  // this skips it entirely for the common case of an unchanged email.
  // Done BEFORE the user_profiles write so the two never disagree: if this
  // fails, the profile row (including its email) is left untouched too; if
  // the profile write fails afterwards, this change is undone (below). And
  // only after every refusal above, so a 4xx never leaves it half-done.
  const emailChanged = email !== target.email;
  if (emailChanged) {
    const { error: emailError } = await admin.auth.admin.updateUserById(targetUserId, {
      email,
      email_confirm: true,
    });
    if (emailError) {
      return json({ error: emailError.message }, 400);
    }
  }

  const { error: profileError } = await admin
    .from("user_profiles")
    .update({
      email,
      full_name: body.full_name ?? null,
      phone: asNormalizedNumberString(body.phone) || null,
      user_ident: asTrimmedString(body.user_ident) || null,
      // Only touched when a department was actually sent — omitting it used
      // to wipe the user's home department (code review 2026-09-26).
      department_id: departmentRequested ? requestedDepartmentId : target.department_id,
      // The requested department's own costumer_id is authoritative — for a
      // regular admin this is always target.costumer_id unchanged (the
      // check above already enforced that match), but a sysadm can
      // move a user to a department under a DIFFERENT costumer, which must
      // update costumer_id to match or it'd go stale relative to
      // department_id.
      costumer_id: departmentRequested ? (requestedDepartmentRow?.costumer_id ?? target.costumer_id) : target.costumer_id,
      role,
    })
    .eq("user_id", targetUserId);

  if (profileError) {
    // Undo the login-email change so auth.users and user_profiles keep the
    // same address (code review M20). Best-effort: if even this fails, the
    // 500 below reaches support, who can see both addresses in the log.
    if (emailChanged && target.email) {
      const { error: revertError } = await admin.auth.admin.updateUserById(targetUserId, { email: target.email, email_confirm: true });
      if (revertError) console.error("[update-user] could not revert the login email after a failed profile write:", revertError.message);
    }
    return json({ error: profileError.message }, 500);
  }

  return json({ ok: true }, 200);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("update-user", functionHandler);
