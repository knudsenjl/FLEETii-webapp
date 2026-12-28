// Opens another page already working in a given department/costumer: the
// scope travels in the new page's history entry (lib/pageScope.ts,
// AuthContext's scopeNavigationState). Replaces useScopeSwitch/
// useScopeSwitchGroup (code review 2026-12-27, L12): those once wrapped an
// async switch-department call with a "Vent…" state and an error popup, but
// since the Data Filter was retired the switch is instant, so their
// isSwitching/error parts were always false/null and only made the call
// sites look busier than they are.
import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";

/** Returns `open(departmentId, costumerId, to)`: navigates to `to` with that page scope. A null department means the whole costumer ("Alle"). */
export function useOpenInScope(): (departmentId: string | null, costumerId: string | null | undefined, to: string) => void {
  const { scopeNavigationState } = useAuth();
  const navigate = useNavigate();
  return useCallback(
    (departmentId, costumerId, to) => navigate(to, { state: scopeNavigationState(departmentId, costumerId) }),
    [navigate, scopeNavigationState],
  );
}
