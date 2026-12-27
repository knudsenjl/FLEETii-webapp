import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";

/**
 * Like useScopeSwitch, for a page with several drill-down buttons (each
 * passes its own `key`, e.g. "fleet", "koretojer", "brugere"). Used by
 * CostumerDetailsPage.tsx (whole costumer) and DepartmentDetailsPage.tsx
 * (selectedDepartmentId). Opening the page is instant now (the scope travels
 * in the new page's history entry, see lib/pageScope.ts), so
 * isSwitching/error/activeKey are kept only so existing callers read
 * unchanged: always false/null/null.
 */
export function useScopeSwitchGroup() {
  const { scopeNavigationState } = useAuth();
  const navigate = useNavigate();

  const switchAndNavigate = async (_key: string, departmentId: string | null, costumerId: string | null | undefined, to: string) => {
    navigate(to, { state: scopeNavigationState(departmentId, costumerId) });
  };

  return { isSwitching: false, error: null as string | null, activeKey: null as string | null, switchAndNavigate };
}
