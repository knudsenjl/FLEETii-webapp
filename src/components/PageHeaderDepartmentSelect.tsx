// The title bar's Afdeling dropdown for a user/admin/receptionist with more
// than one department (simple department selection, 2026-12-27). Split out
// of PageHeaderView.tsx (code review 2026-12-27, L23); props-only.
// Type-only: erased at build time, so this does not load AuthContext/Supabase.
import type { DepartmentOption } from "../contexts/AuthContext";

/** Option value for "Alle mine afdelinger" (every other value is a real department id). */
const AFDELING_ALL_GRANTS = "__alle__";

interface PageHeaderDepartmentSelectProps {
  /** The page's department. */
  afdelingId: string | null;
  /** True while the page shows "Alle mine afdelinger". */
  afdelingScopedToAllGrants: boolean;
  afdelingOptions: DepartmentOption[];
  /** Offer "Alle mine afdelinger" (list pages). */
  allowAll: boolean;
  /** A real department was picked. */
  handleSwitch: (departmentId: string) => void;
  /** "Alle mine afdelinger" was picked. */
  switchToAllGrants: () => void;
}

/** The plain Afdeling <select> in the title bar (see the file comment). */
export function PageHeaderDepartmentSelect({
  afdelingId,
  afdelingScopedToAllGrants,
  afdelingOptions,
  allowAll,
  handleSwitch,
  switchToAllGrants,
}: PageHeaderDepartmentSelectProps) {
  return (
    <select
      aria-label="Afdeling"
      value={afdelingScopedToAllGrants ? AFDELING_ALL_GRANTS : (afdelingId ?? "")}
      onChange={(e) => {
        if (e.target.value === AFDELING_ALL_GRANTS) switchToAllGrants();
        else handleSwitch(e.target.value);
      }}
      className="tap-target-44 h-8 max-w-[9rem] truncate rounded-lg border border-brand-200 bg-brand-50/60 px-2 text-sm text-brand-800 outline-none focus:border-accent-500"
    >
      {afdelingOptions.map((department) => (
        <option key={department.department_id} value={department.department_id}>
          {department.name}
        </option>
      ))}
      {allowAll && <option value={AFDELING_ALL_GRANTS}>Alle mine afdelinger</option>}
    </select>
  );
}
