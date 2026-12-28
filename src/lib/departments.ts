// Shared "fetch a costumer's departments, for a picker/filter" helper —
// VehiclesPage.tsx/NewVehiclePage.tsx/UserDetailsPage.tsx/
// FleetManagementPage.tsx each re-implemented the same
// `.from("departments").select("department_id, name")...order("name")`
// query (plus its own identical DepartmentOption type) at their own call
// site. Centralizing the query here doesn't change any of their own
// surrounding guard/effect logic (cancellation, "skip while a prerequisite
// hasn't loaded yet", FleetManagementPage's cross-costumer "Alle" case) —
// each page still owns that.
import { supabase } from "./supabase";
import { fetchAllPages } from "./bookingWindows";

/** costumer_id is included so a cross-costumer caller (FleetManagementPage.tsx's own "Alle" Kunde filter — the only case where a returned option's costumer isn't already known from the request) can tell which costumer a given department belongs to, e.g. to auto-select that costumer once one of its departments is picked. */
export type DepartmentOption = { department_id: string; name: string; costumer_id: string };

/**
 * Fetches every department for `costumerId`, ordered by name — or, when
 * `costumerId` is null/empty, every department platform-wide (only
 * meaningful for a sysadm's unscoped "Alle" view, see
 * FleetManagementPage.tsx's own use). Returns [] (never throws) on a
 * Supabase error, matching every existing call site's own "ignore the
 * error, just show nothing" behavior. Read page by page (fetchAllPages): the
 * platform-wide list can pass PostgREST's 1000-row cap (code review
 * 2026-12-27, L2).
 */
export async function fetchDepartmentOptions(costumerId?: string | null): Promise<DepartmentOption[]> {
  try {
    return await fetchAllPages((from, to) => {
      const query = supabase.from("departments").select("department_id, name, costumer_id");
      return (costumerId ? query.eq("costumer_id", costumerId) : query)
        .order("name", { ascending: true })
        .order("department_id", { ascending: true })
        .range(from, to)
        .returns<DepartmentOption[]>();
    });
  } catch {
    return [];
  }
}
