// Netlify Function: reverses delete-user.mts — lifts the Auth ban (so the
// user can log in again) and clears `user_profiles.deleted_at`. Mirrors
// delete-user.mts's own auth/scope checks exactly (requireAdmin, caller/
// target department match with the sysadm bypass), since the same
// question — "is this caller allowed to manage this particular user?" —
// applies in both directions. No "last remaining admin" check here, unlike
// delete-user.mts: restoring access can only ever ADD admin coverage back to
// a department, never remove it.
//
// Uses the service-role key, same reasoning as delete-user.mts: bans/unbans
// go through the Auth Admin API, which only the service-role key can call,
// so this can't be a plain client-side RLS-covered update the way
// CostumerDetailsPage's own block/reactivate toggle is (see
// costumers_add_deactivated_at.sql) — a costumer's deactivated_at is just a
// row flag, nothing in auth.users to touch.
import { getAdminClient } from "./_shared/adminClient.js";
import { findOwnDepartmentIds } from "./_shared/departmentLookup.js";
import { isSysadmRole, requireAdmin } from "./_shared/serverAuth.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";
import { asUuid } from "../../src/lib/requestValidation.js";

type UnblockUserBody = { userId?: string };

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

  let body: UnblockUserBody;
  try {
    body = (await req.json()) as UnblockUserBody;
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }

  const targetUserId = asUuid(body.userId);
  if (!targetUserId) {
    return json({ error: "userId er påkrævet." }, 400);
  }


  const [{ data: caller }, { data: target }] = await Promise.all([
    admin
      .from("user_profiles")
      .select("department_id, role")
      .eq("user_id", authResult.userId)
      .maybeSingle<{ department_id: string | null; role: string }>(),
    admin
      .from("user_profiles")
      .select("department_id, role, deleted_at")
      .eq("user_id", targetUserId)
      .maybeSingle<{ department_id: string | null; role: string; deleted_at: string | null }>(),
  ]);

  if (!target) {
    return json({ error: "Brugeren findes ikke." }, 404);
  }
  const callerIsSysadm = isSysadmRole(caller?.role);
  // A regular admin must never be able to act on a sysadm's account
  // — same reasoning as delete-user.mts (this endpoint's exact reverse):
  // department_id can coincide with a regular admin's own through a
  // leftover scope pointer from the retired Data Filter, which would otherwise let the department-match
  // check below pass. Checked before any mutation.
  if (!callerIsSysadm && isSysadmRole(target.role)) {
    return json({ error: "Du kan ikke genetablere en sysadm." }, 403);
  }
  // A sysadm isn't scoped to one department — same platform-wide
  // exception as delete-user.mts.
  // The target's HOME department must be one of the caller's own
  // departments (home + user_departments grants) — the same rule as the
  // user_profiles/user_settings RLS policies (can_access_department(), see
  // supabase/department_access_simple.sql). There is no "current" department
  // any more: a page picks which of them it shows (lib/pageScope.ts).
  const callerDepartmentIds =
    caller && !callerIsSysadm ? await findOwnDepartmentIds(admin, { userId: authResult.userId, departmentId: caller.department_id }) : null;
  if (!caller || (!callerIsSysadm && !(target.department_id && callerDepartmentIds?.has(target.department_id)))) {
    return json({ error: "Du kan kun genetablere brugere i din egen afdeling." }, 403);
  }
  if (!target.deleted_at) {
    return json({ error: "Brugeren er ikke blokeret." }, 409);
  }

  // Lifts the ban — "none" is the Auth Admin API's own literal for clearing
  // ban_duration (mirrors the "876000h ≈ forever" special-case comment in
  // delete-user.mts for the opposite direction).
  const { error: unbanError } = await admin.auth.admin.updateUserById(targetUserId, {
    ban_duration: "none",
  });
  if (unbanError) {
    return new Response(
      JSON.stringify({ error: `Kunne ikke fjerne login-spærringen: ${unbanError.message}` }),
      { status: 500 },
    );
  }

  const { error: restoreError } = await admin
    .from("user_profiles")
    .update({ deleted_at: null })
    .eq("user_id", targetUserId);
  if (restoreError) {
    console.error("[unblock-user] restore failed after the auth account was already unbanned:", restoreError);
    return json({ error: restoreError.message }, 500);
  }

  return json({ ok: true }, 200);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("unblock-user", functionHandler);
