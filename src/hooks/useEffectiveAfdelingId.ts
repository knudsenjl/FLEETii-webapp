import { useMemo } from "react";
import { useAuth } from "../contexts/AuthContext";
import { isSysadm as isSysadmRole } from "../lib/roles";

/**
 * The page's department (afdelingId — the title-row choice, see
 * lib/pageScope.ts), applied only if it's actually relevant to
 * `targetCostumerId` — else null (no narrowing, whole-costumer view). Shared
 * by VehiclesPage.tsx/DepartmentPage.tsx/FleetManagementPage.tsx, whose own
 * copies of this exact formula used to drift independently before being
 * centralized here.
 *
 * afdelingScopedToAllGrants ("Alle mine afdelinger" in the title-row
 * dropdown, non-sysadm) forces this to null regardless of afdelingId: a
 * regular admin's afdelingId is never null (it falls back to the home
 * department), so without this check they could never reach a page's own
 * whole-costumer view.
 *
 * The membership check (afdelingId must be one of availableDepartments,
 * and — for a sysadm — must belong to targetCostumerId) guards against a
 * page rendered for a DIFFERENT costumer than the chosen department's:
 * without it, that foreign department_id would incorrectly try to narrow
 * the list to nothing instead of correctly showing the whole (unrelated)
 * costumer.
 *
 * Memoized — availableDepartments can span every department platform-wide
 * for a sysadm, so this membership scan is worth skipping on renders where
 * none of its own inputs actually changed.
 */
export function useEffectiveAfdelingId(targetCostumerId: string | null): string | null {
  const { profile, afdelingId, availableDepartments, afdelingScopedToAllGrants } = useAuth();
  const isSysadm = isSysadmRole(profile?.role);

  return useMemo(() => {
    if (!isSysadm && afdelingScopedToAllGrants) return null;
    if (
      afdelingId &&
      availableDepartments.some((d) => d.department_id === afdelingId && (!isSysadm || d.costumerId === targetCostumerId))
    ) {
      return afdelingId;
    }
    return null;
  }, [isSysadm, afdelingScopedToAllGrants, afdelingId, availableDepartments, targetCostumerId]);
}

/**
 * The department ids a non-sysadm's "Alle mine afdelinger" covers: their
 * Hjemmeafdeling plus their user_departments grants (availableDepartments),
 * the same set RLS's can_access_department() allows. null for a sysadm,
 * whose "Alle" is the page's Kunde (or everything) instead.
 *
 * Code review M14: VehiclesPage/FleetManagementPage used to read "Alle mine
 * afdelinger" as every department of the costumer, AllBookingsPage/
 * DepartmentPage/ReceptionPage as home + grants. Every list page now uses
 * this one set. Memoized on the sorted ids, so it is a stable value.
 */
export function useOwnDepartmentIds(): Set<string> | null {
  const { profile, availableDepartments } = useAuth();
  const isSysadm = isSysadmRole(profile?.role);
  const key = isSysadm ? null : availableDepartments.map((d) => d.department_id).sort().join(",");
  return useMemo(() => (key === null ? null : new Set(key.split(",").filter(Boolean))), [key]);
}
