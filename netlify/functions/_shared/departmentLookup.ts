// Shared department lookups: findRequestedDepartment (create-user.mts,
// update-user.mts) and the "find or create a department by name" helper for
// the bulk-import Netlify Functions (bulk-import-users.mts,
// bulk-import-vehicles.mts) — no
// such helper existed before this; department creation was previously only
// ever a plain client-side insert on DepartmentDetailsPage.tsx. Department
// names aren't guaranteed unique across costumers, so every lookup/insert
// here is always scoped by costumerId, never by name alone.
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Resolves `name` to a department_id under `costumerId`, creating the
 * department if no matching row exists yet — the "unknown department in an
 * import file just gets created" behavior. `name` is assumed already
 * trimmed and non-empty; callers should skip calling this at all for a
 * blank department cell (matching create-user.mts's existing "no
 * department ⇒ department_id: null" behavior).
 *
 * Callers processing many rows in one batch should call this sequentially
 * (not via Promise.all) and cache the result per name — concurrent calls
 * for the same brand-new department name could both miss the SELECT and
 * both INSERT, creating a duplicate.
 */
async function findOrCreateDepartment(
  admin: SupabaseClient,
  { name, costumerId }: { name: string; costumerId: string },
): Promise<{ departmentId: string } | { error: string }> {
  const { data: existing, error: selectError } = await admin
    .from("departments")
    .select("department_id")
    .eq("name", name)
    .eq("costumer_id", costumerId)
    .maybeSingle<{ department_id: string }>();

  if (selectError) {
    return { error: selectError.message };
  }
  if (existing) {
    return { departmentId: existing.department_id };
  }

  const { data: created, error: insertError } = await admin
    .from("departments")
    .insert({ name, costumer_id: costumerId })
    .select("department_id")
    .single<{ department_id: string }>();

  if (insertError || !created) {
    return { error: insertError?.message ?? "Kunne ikke oprette afdeling." };
  }
  return { departmentId: created.department_id };
}

/** A department row as create-user.mts/update-user.mts need it — its id plus the costumer it belongs to (authoritative for the user's own costumer_id). */
export type RequestedDepartment = { department_id: string; costumer_id: string | null };

/**
 * Resolves the department a create-user/update-user request asks for.
 * Prefers `departmentId` (what UserDetailsPage.tsx sends): an exact,
 * unambiguous lookup. Falls back to `departmentName` for older clients,
 * scoped to `costumerId` when given, since names are only unique per
 * costumer (departments_name_costumer_id_key). A name that still matches
 * more than one department (a sysadm request with no costumer to scope by)
 * is treated as not found rather than silently picking one. The caller
 * still checks the returned row's costumer_id against its own authorization
 * rules; this only resolves, it doesn't authorize.
 */
export async function findRequestedDepartment(
  admin: SupabaseClient,
  { departmentId, departmentName, costumerId }: { departmentId: string | null; departmentName: string | null; costumerId: string | null },
): Promise<{ department: RequestedDepartment | null; error?: string }> {
  if (departmentId) {
    const { data, error } = await admin
      .from("departments")
      .select("department_id, costumer_id")
      .eq("department_id", departmentId)
      .maybeSingle<RequestedDepartment>();
    return { department: data ?? null, error: error?.message };
  }
  if (!departmentName) {
    return { department: null };
  }

  let query = admin.from("departments").select("department_id, costumer_id").eq("name", departmentName);
  if (costumerId) {
    query = query.eq("costumer_id", costumerId);
  }
  const { data, error } = await query.limit(2).returns<RequestedDepartment[]>();
  if (error) {
    return { department: null, error: error.message };
  }
  return { department: data?.length === 1 ? data[0] : null };
}

/** What resolveDepartmentNames found for one name: the department id, or why it couldn't be found/created. */
export type DepartmentResolution = { departmentId: string } | { error: string };

/**
 * Resolves each distinct department name ONE AT A TIME, up front, for the
 * bulk imports. They then process their rows concurrently (see
 * _shared/concurrency.ts), and two rows naming the same new department must
 * never race to create it twice — so all lookups/creation happen here first,
 * sequentially, and the rows just read the map.
 *
 * `allowCreate` decides what an unknown name means: true (sysadm, setting up
 * a costumer) creates it via findOrCreateDepartment; false (a regular admin)
 * makes it a per-row error instead. Imports used to create a department for
 * any name at all, so a typo in the Afdeling column silently produced a new,
 * stray department (code review 2026-09-26).
 */
export async function resolveDepartmentNames(
  admin: SupabaseClient,
  names: Iterable<string>,
  costumerId: string,
  { allowCreate }: { allowCreate: boolean },
): Promise<Map<string, DepartmentResolution>> {
  const resolved = new Map<string, DepartmentResolution>();
  for (const name of names) {
    if (resolved.has(name)) continue;
    if (allowCreate) {
      resolved.set(name, await findOrCreateDepartment(admin, { name, costumerId }));
      continue;
    }
    const { data, error } = await admin
      .from("departments")
      .select("department_id")
      .eq("name", name)
      .eq("costumer_id", costumerId)
      .maybeSingle<{ department_id: string }>();
    resolved.set(
      name,
      error
        ? { error: error.message }
        : data
          ? { departmentId: data.department_id }
          : { error: "findes ikke hos kunden — opret den først under Afdelinger, eller ret stavningen." },
    );
  }
  return resolved;
}

/**
 * Every department that is the user's "own": their home department plus each
 * department they hold a user_departments grant for — the set a page's
 * Afdeling dropdown offers, and the server-side twin of the DB's
 * can_access_department() (supabase/department_access_simple.sql; without its
 * sysadm branch — callers handle sysadm themselves) and is_own_department()
 * (supabase/applied/receptionist_role_add.sql). Used to scope a receptionist to drop-in
 * bookings in their own department(s), and by delete-user/unblock-user/
 * send-vehicle-request to check a department against the caller's own.
 */
export async function findOwnDepartmentIds(
  admin: SupabaseClient,
  { userId, departmentId }: { userId: string; departmentId: string | null },
): Promise<Set<string>> {
  const { data, error } = await admin.from("user_departments").select("department_id").eq("user_id", userId).returns<{ department_id: string }[]>();
  if (error) throw new Error(`Kunne ikke slå brugerens afdelinger op: ${error.message}`);
  const ids = new Set((data ?? []).map((row) => row.department_id));
  if (departmentId) ids.add(departmentId);
  return ids;
}

/**
 * Whether a vehicle is linked (vehicle_departments) to at least one of the
 * given departments — the Function-side twin of the vehicle checks in RLS.
 * Used to keep a regular admin to the vehicles of their own departments
 * (findOwnDepartmentIds), the same rule RLS applies through
 * can_access_department() (code review 2026-12-27, M1). Throws on a DB error.
 */
export async function isVehicleInDepartments(admin: SupabaseClient, vehicleId: string, departmentIds: Set<string>): Promise<boolean> {
  if (departmentIds.size === 0) return false;
  const { data, error } = await admin
    .from("vehicle_departments")
    .select("department_id")
    .eq("vehicle_id", vehicleId)
    .in("department_id", [...departmentIds])
    .limit(1)
    .returns<{ department_id: string }[]>();
  if (error) throw new Error(`Kunne ikke slå køretøjets afdelinger op: ${error.message}`);
  return (data ?? []).length > 0;
}

/** The 403 text every Function gives a regular admin acting outside their own departments. */
export const OUTSIDE_OWN_DEPARTMENTS_ERROR = "Du har kun adgang til dine egne afdelinger.";

/**
 * Department scope for the bulk imports: `own` is the set a regular admin
 * may import into (Hjemmeafdeling + grants), or null for a sysadm, who is
 * unrestricted within the chosen costumer; `home` is where a row with a
 * blank Afdeling goes — the department the import page was opened in
 * (code review 2026-12-27, L14), else the admin's Hjemmeafdeling.
 */
export type ImportDepartmentScope = { own: Set<string> | null; home: string | null };

/**
 * Builds the import scope (see ImportDepartmentScope). `requestedDefault` is
 * the department the client's import page was working in; it is checked
 * like any department a client sends: an admin's must be one of their own,
 * a sysadm's must belong to the costumer being imported into.
 */
export async function buildImportDepartmentScope(
  admin: SupabaseClient,
  { isSysadm, userId, callerDepartmentId, costumerId, requestedDefault }: {
    isSysadm: boolean;
    userId: string;
    callerDepartmentId: string | null;
    costumerId: string;
    requestedDefault: string | null;
  },
): Promise<ImportDepartmentScope | { error: string }> {
  if (isSysadm) {
    if (!requestedDefault) return { own: null, home: null };
    const { data } = await admin
      .from("departments")
      .select("department_id")
      .eq("department_id", requestedDefault)
      .eq("costumer_id", costumerId)
      .maybeSingle<{ department_id: string }>();
    return data ? { own: null, home: data.department_id } : { error: "Afdelingen hører ikke til den valgte kunde." };
  }
  const own = await findOwnDepartmentIds(admin, { userId, departmentId: callerDepartmentId });
  if (requestedDefault && !own.has(requestedDefault)) return { error: OUTSIDE_OWN_DEPARTMENTS_ERROR };
  return { own, home: requestedDefault ?? callerDepartmentId };
}

/**
 * Applies the import scope to one row's resolved department (code review
 * 2026-12-27, M1, L12 and L14): a blank Afdeling goes to `scope.home`; a
 * regular admin's department must be one of their own — before, a blank row
 * created a user/order with no department at all, which create-user.mts
 * already refuses for an admin and which RLS can then never reach. A sysadm
 * keeps whatever the row says, and a blank stays blank without a default.
 */
export function scopeImportDepartment(
  departmentId: string | null,
  departmentName: string | null,
  scope: ImportDepartmentScope,
): { departmentId: string | null } | { error: string } {
  if (!departmentId) {
    if (scope.home) return { departmentId: scope.home };
    return scope.own ? { error: "Afdeling mangler." } : { departmentId: null };
  }
  if (!scope.own) return { departmentId };
  return scope.own.has(departmentId) ? { departmentId } : { error: `Afdeling "${departmentName ?? ""}": ikke en af dine afdelinger.` };
}
