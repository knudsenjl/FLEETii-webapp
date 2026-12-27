import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";

/**
 * Opens another page already working in a given department/costumer, for a
 * drill-down button (e.g. Kundeadministration → Afdelingsdetaljer). The scope
 * travels in the new page's own history entry (scopeNavigationState, see
 * lib/pageScope.ts); nothing is saved, so this can't fail or take time.
 * isSwitching/error are kept (always false/null) so existing callers that
 * show a spinner or an error read unchanged.
 */
export function useScopeSwitch() {
  const { scopeNavigationState } = useAuth();
  const navigate = useNavigate();

  const switchAndNavigate = async (departmentId: string | null, costumerId: string | null | undefined, to: string) => {
    navigate(to, { state: scopeNavigationState(departmentId, costumerId) });
  };

  return { isSwitching: false, error: null as string | null, switchAndNavigate };
}
