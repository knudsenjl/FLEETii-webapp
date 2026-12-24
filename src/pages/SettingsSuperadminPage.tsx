// The "sysadm" settings page ("/settings-superadmin" — reached via
// the round settings button in PageHeader.tsx, only for role "FLEETii
// admin"; see SettingsAdminPage.tsx for the department-wide variant, and
// UserDetailsPage.tsx's own personal-settings section — reached via the
// same button, self-view of "/user-details/:ownUserId" — for the personal
// variant every role has). Empty shell for now, no content yet. Redesign
// 2026-12-24: the Reservationsdetaljer look (SheetPanel + TileCard); the
// placeholder text is neutral grey, not red (UI rules: red only for problems).
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { SheetPanel } from "../components/SheetPanel";
import { TileCard } from "../components/TileCard";

/** Settings page for role "sysadm". */
export function SettingsSuperadminPage() {
  return (
    <PageShell>
      <PageHeader title="Indstillinger" />

      <SheetPanel>
        <TileCard>
          <p className="text-sm text-brand-500">Denne side er ikke designet endnu.</p>
          <p className="text-sm text-brand-500">Denne side skal indeholde de indstillinger, der er nødvendige for Robert.</p>
        </TileCard>
      </SheetPanel>
    </PageShell>
  );
}
