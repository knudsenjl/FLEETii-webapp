// Bulk user-import page ("/import-users" — reached via DepartmentPage.tsx's
// "Opret brugere fra fil" button). Thin wrapper around BulkImportPage (see
// its own doc comment for the shared mechanics) — POSTs to
// netlify/functions/bulk-import-users.mts.
// Always mobile-first, as on an iPhone, on every screen size (`narrow`, 2026-12-21).
import { BulkImportPage } from "../components/BulkImportPage";

export function ImportUsersPage() {
  return (
    <BulkImportPage
      pageTitle="Opret brugere fra fil"
      endpoint="bulk-import-users"
      templateBaseName="brugere"
      nounPlural="Brugere"
      formatResultNoun={(count) => `${count} bruger${count === 1 ? "" : "e"}`}
      narrow
    />
  );
}
