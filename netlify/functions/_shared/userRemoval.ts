// Permission checks shared by the two ways of removing a user (2026-12-28):
// delete-user.mts ("Bloker adgang": bans the login, archives the profile)
// and purge-user.mts ("Slet": deletes a blocked user permanently). Both run
// with the service-role key, which bypasses RLS, so the scoping RLS would
// otherwise give is re-checked here explicitly:
// - A regular admin may only remove a user whose Hjemmeafdeling is one of
//   their own departments (home + user_departments grants, the same rule as
//   RLS's can_access_department()). A sysadm may remove anyone.
// - A regular admin may never remove a sysadm (a leftover scope pointer
//   could otherwise make a sysadm look like part of their department).
// - Optionally, the last active admin of a department (home or grant, see
//   src/lib/adminCoverage.ts), or the last active sysadm, can't be removed: nobody could then manage that department's
//   users, and a sysadm can't be recreated through the app at all.
import type { SupabaseClient } from "@supabase/supabase-js";
import { findOwnDepartmentIds } from "./departmentLookup.js";
import { isAnyAdminRole, isSysadmRole } from "./serverAuth.js";
import { findDepartmentsWithoutOtherAdmin, lastAdminMessage } from "../../../src/lib/adminCoverage.js";

/** The parts of the user being removed that the checks (and callers) need. */
export type RemovalTarget = { department_id: string | null; role: string; deleted_at: string | null };

/** The result: the target when the caller may remove them, otherwise an answer (status + Danish message) for the browser. */
export type RemovalCheck = { ok: true; target: RemovalTarget } | { ok: false; status: number; error: string };

/**
 * Checks that `callerUserId` may remove `targetUserId` (see the top of this
 * file). `protectLastAdmin` adds the last-admin rule; leave it off when
 * removing an already-blocked user, who no longer covers their department.
 * 5xx only for a real database fault.
 */
export async function checkUserRemoval(
  admin: SupabaseClient,
  callerUserId: string,
  targetUserId: string,
  opts: { protectLastAdmin: boolean },
): Promise<RemovalCheck> {
  const [{ data: caller }, { data: target }] = await Promise.all([
    admin.from("user_profiles").select("department_id, role").eq("user_id", callerUserId).maybeSingle<{ department_id: string | null; role: string }>(),
    admin.from("user_profiles").select("department_id, role, deleted_at").eq("user_id", targetUserId).maybeSingle<RemovalTarget>(),
  ]);

  if (!target) return { ok: false, status: 404, error: "Brugeren findes ikke." };
  const callerIsSysadm = isSysadmRole(caller?.role);
  if (!callerIsSysadm && isSysadmRole(target.role)) return { ok: false, status: 403, error: "Du kan ikke slette en sysadm." };

  const callerDepartmentIds =
    caller && !callerIsSysadm ? await findOwnDepartmentIds(admin, { userId: callerUserId, departmentId: caller.department_id }) : null;
  if (!caller || (!callerIsSysadm && !(target.department_id && callerDepartmentIds?.has(target.department_id)))) {
    return { ok: false, status: 403, error: "Du kan kun slette brugere i din egen afdeling." };
  }

  if (opts.protectLastAdmin && isAnyAdminRole(target.role)) {
    // Only ACTIVE colleagues count: per department for an admin,
    // platform-wide for a sysadm.
    if (isSysadmRole(target.role)) {
      const { count, error } = await admin
        .from("user_profiles")
        .select("user_id", { count: "exact", head: true })
        .eq("role", target.role)
        .is("deleted_at", null)
        .neq("user_id", targetUserId);
      if (error) return { ok: false, status: 500, error: error.message };
      if (!count) return { ok: false, status: 409, error: "Kan ikke blokere den sidste systemadministrator." };
    } else {
      const coverage = await findDepartmentsWithoutOtherAdmin(admin, { userId: targetUserId, homeDepartmentId: target.department_id });
      if (!coverage.ok) return { ok: false, status: 500, error: coverage.error };
      if (coverage.uncovered.length > 0) return { ok: false, status: 409, error: lastAdminMessage("blokere", coverage.uncovered) };
    }
  }

  return { ok: true, target };
}
