// The "last administrator" rule: blocking an admin, or changing their role,
// must not leave a department without an administrator. Shared by the server
// (_shared/userRemoval.ts and update-user.mts, where it is enforced) and by
// UserDetailsPage.tsx, which checks it first to explain why Bloker adgang
// isn't possible.
//
// Since 2026-12-30 an admin counts for every department they can manage:
// their Hjemmeafdeling plus their user_departments grants, the same set as
// can_access_department(). Before, only the Hjemmeafdeling counted, so an
// admin could be impossible to block even though a colleague with access to
// all departments was there.
import type { SupabaseClient } from "@supabase/supabase-js";

/** One row of user_departments, as read here. */
type GrantRow = { user_id: string; department_id: string };

/** The names of the departments only `userId` administers, or the database error. */
export type AdminCoverage = { ok: true; uncovered: string[] } | { ok: false; error: string };

/**
 * Finds the departments that would have no active administrator left without
 * the admin `userId`: of their Hjemmeafdeling (`homeDepartmentId`) and
 * grants, those no other active admin has as home or grant. Returns names,
 * for the message; an empty list means they can be blocked or demoted.
 */
export async function findDepartmentsWithoutOtherAdmin(
  client: SupabaseClient,
  { userId, homeDepartmentId }: { userId: string; homeDepartmentId: string | null },
): Promise<AdminCoverage> {
  const own = await client.from("user_departments").select("user_id, department_id").eq("user_id", userId).returns<GrantRow[]>();
  if (own.error) return { ok: false, error: own.error.message };
  const departmentIds = new Set((own.data ?? []).map((row) => row.department_id));
  if (homeDepartmentId) departmentIds.add(homeDepartmentId);
  if (departmentIds.size === 0) return { ok: true, uncovered: [] };
  const ids = [...departmentIds];

  /** Active admins other than this one; each query below narrows it. */
  const otherAdmins = () =>
    client.from("user_profiles").select("user_id, department_id").eq("role", "admin").is("deleted_at", null).neq("user_id", userId);

  // Covered by an admin whose Hjemmeafdeling it is.
  const byHome = await otherAdmins().in("department_id", ids).returns<GrantRow[]>();
  if (byHome.error) return { ok: false, error: byHome.error.message };
  for (const row of byHome.data ?? []) departmentIds.delete(row.department_id);

  // Covered by an admin with a grant for it.
  if (departmentIds.size > 0) {
    const grants = await client
      .from("user_departments")
      .select("user_id, department_id")
      .in("department_id", [...departmentIds])
      .neq("user_id", userId)
      .returns<GrantRow[]>();
    if (grants.error) return { ok: false, error: grants.error.message };
    const grantRows = grants.data ?? [];
    // In chunks: each id adds ~37 characters to the request URL.
    const holderIds = [...new Set(grantRows.map((row) => row.user_id))];
    const adminIds = new Set<string>();
    for (let from = 0; from < holderIds.length; from += 100) {
      const holders = await otherAdmins().in("user_id", holderIds.slice(from, from + 100)).returns<GrantRow[]>();
      if (holders.error) return { ok: false, error: holders.error.message };
      for (const row of holders.data ?? []) adminIds.add(row.user_id);
    }
    for (const row of grantRows) if (adminIds.has(row.user_id)) departmentIds.delete(row.department_id);
  }
  if (departmentIds.size === 0) return { ok: true, uncovered: [] };

  const names = await client
    .from("departments")
    .select("name")
    .in("department_id", [...departmentIds])
    .order("name", { ascending: true })
    .returns<{ name: string | null }[]>();
  if (names.error) return { ok: false, error: names.error.message };
  // Never an empty list here, even if a name couldn't be read: empty means "allowed".
  const found = (names.data ?? []).map((row) => row.name ?? "—");
  return { ok: true, uncovered: found.length > 0 ? found : ["—"] };
}

/** The Danish explanation, e.g. "Kan ikke blokere den sidste administrator i Leasingbiler." `action` is what was refused. */
export function lastAdminMessage(action: "blokere" | "ændre rollen for", departmentNames: string[]): string {
  return `Kan ikke ${action} den sidste administrator i ${departmentNames.join(", ")}.`;
}
