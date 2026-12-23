// The per-department settings page ("/department-settings" — reached via the
// round settings button in PageHeader.tsx for role "admin", or via
// DepartmentDetailsPage.tsx's own "Indstillinger" button for either role
// (route relaxed from requireRole="admin" to requireAdmin 2026-09-14, so
// sysadm can reach it too now — purely driven by afdelingId from context
// below, no role branching in this file itself, and every department_
// settings/departments write here already allowed sysadm via
// is_fleetii_admin()/"any costumer" RLS bypasses predating this change).
// PageHeader's own gear-menu item ("Afdelingsindstillinger") stays admin-only
// though — sysadm's gear menu still points at "/settings-superadmin"
// (settingsMenuItemsForRole in PageHeader.tsx, deliberately untouched); see
// SettingsSuperadminPage.tsx for that sysadm-only platform-wide variant, and
// UserDetailsPage.tsx's own personal-settings section — reached via the
// same button, self-view of "/user-details/:ownUserId" — for the personal
// variant every role has, retired from a standalone "/settings-user" page).
// Three separate tables (per user request, split back out of the single
// merged table an earlier request had combined them into): "Afdelingsoplysninger"
// (Navn/Adresse — plain columns on the departments row itself, not a
// department_settings row — plus the two use_user_ident/use_vehicle_ident
// ID-display checkboxes, hand-rolled below rather than routed through
// StandardSettings since Navn/Adresse live on a different table entirely)
// shown FIRST, then RettighederSettings (the 4 Tillad_* permission
// checkboxes, own "Tilladelser" header row, same component UserDetailsPage
// uses for its own Tillad_* sections), then a "Indstillinger"
// StandardSettings table (standard duration/interval/timeout values, and —
// as the last row's embedded content — the "Anvendelse" list editor, still
// its own AnvendelseSettings component/table underneath, just relocated
// into this row's value cell instead of its own separate page section)
// shown LAST. All three run in deferSave mode, sharing ONE "Opdater"/
// "Fortryd" pair — same functionality as UserDetailsPage's own self-view
// section: StandardSettings renders that pair itself (see its own deferSave
// doc comment), right after the Indstillinger table, which is already last
// on the page; RettighederSettings' own dirtiness/save/revert, and this
// page's own Afdelingsoplysninger draft, both feed into it via
// onExtraCommit/onExtraRevert/extraDirty, exactly like UserDetailsPage
// wires its embedded AnvendelseSettings into that same mechanism. See
// indstillingerSettings and the Afdelingsoplysninger state below.
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { STACKED_INPUT_CLASS } from "../lib/formStyles";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { SheetPanel } from "../components/SheetPanel";
import { Button } from "../components/Button";
import { StackedField, TileCard } from "../components/TileCard";
import { FieldInfoButton } from "../components/FieldInfoButton";
import { AnvendelseSettings } from "../components/AnvendelseSettings";
import { StandardSettings, STANDARDER, type StandardSetting } from "../components/StandardSettings";
import { RettighederSettings, type RettighederSettingsHandle } from "../components/RettighederSettings";
import { invalidateIdentSettingsCache } from "../hooks/useIdentSettings";
import { supabase } from "../lib/supabase";

/** Raw shape of the two use_*_ident rows as selected in the Afdelingsoplysninger fetch below. */
type IdentRow = { name: string; value_bool: boolean | null };

/** Settings page ("/department-settings"): the header's current department (afdelingId) in a SheetPanel, with the shared Fortryd · Opdater pair pinned in the footer. The content itself is DepartmentSettingsPanel below, which DepartmentDetailsPage.tsx also shows in place (user request 2026-12-23). */
export function SettingsAdminPage() {
  const { afdelingId } = useAuth();
  /** The SheetPanel footer element: StandardSettings portals the shared Fortryd · Opdater pair into it, so the pair stays visible while the Indstillinger card is folded (it saves every card on the page). State, not a ref, so StandardSettings re-renders once the element exists. */
  const [footerElement, setFooterElement] = useState<HTMLDivElement | null>(null);

  return (
    <PageShell>
      {/* "* skal udfyldes" sits in the title bar (user request 2026-12-23, as on UserDetailsPage). */}
      <PageHeader
        title="Afdelingens indstillinger"
        titleAside={<span className="shrink-0 text-xs whitespace-nowrap text-brand-500 italic">* skal udfyldes</span>}
      />
      <SheetPanel footer={<div ref={setFooterElement} />}>
        <DepartmentSettingsPanel departmentId={afdelingId} actionsContainer={footerElement} />
      </SheetPanel>
    </PageShell>
  );
}

interface DepartmentSettingsPanelProps {
  /** The department whose settings are shown and saved. */
  departmentId: string | null;
  /** Where the shared Fortryd · Opdater pair is portalled (usually a SheetPanel footer); null until that element exists. */
  actionsContainer: HTMLElement | null;
  /** Called after a successful Opdater, e.g. so a page listing the department can reload its name/address. */
  onSaved?: () => void;
}

/**
 * One department's settings, in the Reservationsdetaljer look: the
 * Afdelingsoplysninger card (Navn, Adresse, the two ID choices and the
 * "Vis tilladelser"/"Vis indstillinger" fold buttons), then the folded
 * Tilladelser and Indstillinger cards. All three save together through one
 * Fortryd · Opdater pair (rendered by StandardSettings into actionsContainer).
 * Used by SettingsAdminPage and in place on DepartmentDetailsPage.tsx.
 */
export function DepartmentSettingsPanel({ departmentId: afdelingId, actionsContainer, onSaved }: DepartmentSettingsPanelProps) {
  /** RettighederSettings' own exposed save()/revert() (see RettighederSettings.tsx's forwardRef) — wired into StandardSettings' onExtraCommit/onExtraRevert below so ONE "Opdater"/"Fortryd" governs every table together, rather than Tilladelser saving each toggle immediately regardless. */
  const rettighederRef = useRef<RettighederSettingsHandle>(null);
  /** Mirrors RettighederSettings' own dirty/clean state (via its onDirtyChange prop) so StandardSettings' Opdater/Fortryd pair knows to stay enabled even when its OWN rows (Standard varighed/interval/Login timeout/Anvendelser) have nothing pending but Tilladelser (or Afdelingsoplysninger, below) does. */
  const [rettighederDirty, setRettighederDirty] = useState(false);
  /** The Tilladelser and Indstillinger cards are folded away until "Vis tilladelser"/"Vis indstillinger" is pressed (user request 2026-12-23, same as UserDetailsPage). Folded cards stay mounted, so drafts survive and the shared Opdater still saves them. */
  const [showPermissions, setShowPermissions] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  /** The folding cards' wrappers: scrolled into view when unfolded, since they open below the fold. */
  const permissionsRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (showPermissions) permissionsRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [showPermissions]);
  useEffect(() => {
    if (showSettings) settingsRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [showSettings]);
  // Afdelingsoplysninger's own draft state — Navn/Adresse (departments.name/
  // address, a different table entirely from department_settings) alongside
  // the two use_user_ident/use_vehicle_ident checkboxes (department_settings
  // rows, same table StandardSettings/RettighederSettings below use, just
  // not routed through StandardSettings itself — two plain checkboxes don't
  // need that component's own ceiling/fallback machinery). Hand-rolled
  // rather than a third StandardSettings instance so this page's single
  // shared Opdater/Fortryd pair (rendered by the LAST StandardSettings
  // instance, below) can stay the only commit surface on the page, exactly
  // like RettighederSettings already plugs into it.
  const [deptName, setDeptName] = useState("");
  const [deptAddress, setDeptAddress] = useState("");
  const [savedDeptName, setSavedDeptName] = useState("");
  const [savedDeptAddress, setSavedDeptAddress] = useState("");
  const [useUserIdent, setUseUserIdent] = useState(false);
  const [useVehicleIdent, setUseVehicleIdent] = useState(false);
  const [savedUseUserIdent, setSavedUseUserIdent] = useState(false);
  const [savedUseVehicleIdent, setSavedUseVehicleIdent] = useState(false);
  const [afdelingsoplysningerLoading, setAfdelingsoplysningerLoading] = useState(true);
  const [afdelingsoplysningerError, setAfdelingsoplysningerError] = useState<string | null>(null);
  /** Which (if any) of the two ID-checkbox "?" info popovers is open — same plain-toggle pattern as StandardSettings.tsx's own openInfoName. */
  const [openInfoName, setOpenInfoName] = useState<string | null>(null);

  useEffect(() => {
    if (!afdelingId) {
      setAfdelingsoplysningerLoading(false);
      return;
    }

    let cancelled = false;
    setAfdelingsoplysningerLoading(true);
    setAfdelingsoplysningerError(null);

    const deptFetch = supabase
      .from("departments")
      .select("name, address")
      .eq("department_id", afdelingId)
      .maybeSingle<{ name: string | null; address: string | null }>();
    const identFetch = supabase
      .from("department_settings")
      .select("name, value_bool")
      .in("name", ["use_user_ident", "use_vehicle_ident"])
      .eq("department_id", afdelingId)
      .returns<IdentRow[]>();

    void Promise.all([deptFetch, identFetch]).then(([deptResult, identResult]) => {
      if (cancelled) return;
      if (deptResult.error) {
        setAfdelingsoplysningerError(deptResult.error.message);
        setAfdelingsoplysningerLoading(false);
        return;
      }
      if (identResult.error) {
        setAfdelingsoplysningerError(identResult.error.message);
        setAfdelingsoplysningerLoading(false);
        return;
      }

      const name = deptResult.data?.name ?? "";
      const address = deptResult.data?.address ?? "";
      setDeptName(name);
      setDeptAddress(address);
      setSavedDeptName(name);
      setSavedDeptAddress(address);

      const identMap = Object.fromEntries((identResult.data ?? []).map((row) => [row.name, row.value_bool === true]));
      const userIdent = identMap.use_user_ident ?? false;
      const vehicleIdent = identMap.use_vehicle_ident ?? false;
      setUseUserIdent(userIdent);
      setUseVehicleIdent(vehicleIdent);
      setSavedUseUserIdent(userIdent);
      setSavedUseVehicleIdent(vehicleIdent);

      setAfdelingsoplysningerLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [afdelingId]);

  const afdelingsoplysningerDirty =
    deptName !== savedDeptName ||
    deptAddress !== savedDeptAddress ||
    useUserIdent !== savedUseUserIdent ||
    useVehicleIdent !== savedUseVehicleIdent;

  /** Writes whatever's changed in Afdelingsoplysninger — Navn/Adresse (departments row) and/or the two ID checkboxes (department_settings rows) — called from the shared Opdater button below (via onExtraCommit). Each half only writes if IT changed, same "only touch what's dirty" approach StandardSettings.tsx's own handleUpdateAll uses. */
  const commitAfdelingsoplysninger = async (): Promise<{ error: string | null }> => {
    if (!afdelingId) return { error: null };

    if (deptName !== savedDeptName || deptAddress !== savedDeptAddress) {
      const trimmedName = deptName.trim();
      if (!trimmedName) return { error: "Navn skal udfyldes." };
      const trimmedAddress = deptAddress.trim() || null;

      const { error } = await supabase
        .from("departments")
        .update({ name: trimmedName, address: trimmedAddress })
        .eq("department_id", afdelingId);
      if (error) return { error: error.message };

      setDeptName(trimmedName);
      setDeptAddress(trimmedAddress ?? "");
      setSavedDeptName(trimmedName);
      setSavedDeptAddress(trimmedAddress ?? "");
    }

    if (useUserIdent !== savedUseUserIdent || useVehicleIdent !== savedUseVehicleIdent) {
      const { error } = await supabase.from("department_settings").upsert(
        [
          { name: "use_user_ident", value_bool: useUserIdent, department_id: afdelingId },
          { name: "use_vehicle_ident", value_bool: useVehicleIdent, department_id: afdelingId },
        ],
        { onConflict: "name,department_id" },
      );
      if (error) return { error: error.message };

      invalidateIdentSettingsCache(afdelingId);
      setSavedUseUserIdent(useUserIdent);
      setSavedUseVehicleIdent(useVehicleIdent);
    }

    return { error: null };
  };

  /** Discards Afdelingsoplysninger's own unsaved draft, reverting to the last-loaded/saved snapshot — the read-side counterpart to commitAfdelingsoplysninger, called from the shared Fortryd button below. */
  const revertAfdelingsoplysninger = () => {
    setDeptName(savedDeptName);
    setDeptAddress(savedDeptAddress);
    setUseUserIdent(savedUseUserIdent);
    setUseVehicleIdent(savedUseVehicleIdent);
  };

  /** STANDARDER's (the card's "Indstillinger" title comes from StandardSettings' heading prop in its card look) duration/interval/timeout rows, then a trailing "Anvendelser" row embedding AnvendelseSettings itself (see StandardSettings.tsx's "custom" inputType). The 4 Tillad_* permission checkboxes and the Navn/Adresse/ID-checkbox fields live in their own separate tables instead (rendered above this one, see the JSX below) — no longer merged in here. Memoized since the last row's render() closes over afdelingId — StandardSettings' load effect depends on this array by reference, so an unmemoized inline array would re-trigger a refetch every render. */
  const indstillingerSettings = useMemo<StandardSetting[]>(
    () => [
      ...STANDARDER,
      {
        name: "Anvendelser_row",
        label: "Anvendelser",
        inputType: "custom",
        info: 'Disse anvendelser er tilgængelige for brugerne, som begrundelse for en reservation. Ved at vælge "Andet" kan de angive en anden begrundese',
        render: (labelCell) => (
          <AnvendelseSettings
            labelCell={labelCell}
            table="department_settings"
            scopeColumn="department_id"
            scopeId={afdelingId}
          />
        ),
      },
    ],
    [afdelingId],
  );

  return (
    <>
      {/* Reservationsdetaljer look (user request 2026-12-23), like UserDetailsPage: the white panel with the Afdelingsoplysninger card, whose "Vis tilladelser"/"Vis indstillinger" buttons unfold those two cards below it. The one shared Fortryd · Opdater pair (rendered by StandardSettings) is pinned in the footer. */}
        {/* Afdelingsoplysninger: no title row (the page title says it). Navn/Adresse are stacked fields; the two ID choices are rows like the Tilladelser card's (label and "?" left, checkbox right). Hand-rolled, since Navn/Adresse live on the departments row, not in department_settings. */}
        <TileCard>
          {afdelingsoplysningerLoading && <p className="text-sm text-brand-500">Indlæser…</p>}
          {!afdelingsoplysningerLoading && afdelingsoplysningerError && <p className="text-sm text-red-700">{afdelingsoplysningerError}</p>}
          {!afdelingsoplysningerLoading && !afdelingsoplysningerError && (
            <>
              <StackedField label="Navn *">
                <input
                  type="text"
                  required
                  aria-required="true"
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                  className={STACKED_INPUT_CLASS}
                />
              </StackedField>
              <StackedField label="Adresse">
                <input type="text" value={deptAddress} onChange={(e) => setDeptAddress(e.target.value)} className={STACKED_INPUT_CLASS} />
              </StackedField>
              <ul className="-mx-[14px] divide-y divide-brand-100 border-y border-brand-100">
                {(
                  [
                    {
                      name: "use_user_ident",
                      label: "Anvender Bruger-ID",
                      checked: useUserIdent,
                      onToggle: setUseUserIdent,
                      info: "Brugere kan identificeres med jeres medarbejder nummer eller lign. efter jeres eget valg. Ellers anvendes E-mail som identifikation",
                    },
                    {
                      name: "use_vehicle_ident",
                      label: "Anvender Køretøj-ID",
                      checked: useVehicleIdent,
                      onToggle: setUseVehicleIdent,
                      info: "Jeres køretøjer kan identificeres med et køretøjsnummer eller lign. efter jeres eget valg. Ellers anvendes registreringsnummeret på køretøjet som identifikation",
                    },
                  ] as const
                ).map((row) => (
                  <li key={row.name} className="flex min-h-7 items-center justify-between gap-2 px-[14px] py-1">
                    {/* relative: anchors the "?" pop-up to this label. */}
                    <div className="relative flex min-w-0 items-center gap-1">
                      <label htmlFor={`afdelingsoplysning-${row.name}`} className="min-w-0 text-sm text-brand-900">
                        {row.label}
                      </label>
                      <FieldInfoButton
                        open={openInfoName === row.name}
                        onToggle={() => setOpenInfoName((prev) => (prev === row.name ? null : row.name))}
                        message={row.info}
                      />
                    </div>
                    <input
                      id={`afdelingsoplysning-${row.name}`}
                      type="checkbox"
                      checked={row.checked}
                      onChange={(e) => row.onToggle(e.target.checked)}
                      className="h-4 w-4 shrink-0 rounded border-brand-300 text-brand-600 focus:ring-accent-500"
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
          {/* The two fold buttons, as wide as the fields (like UserDetailsPage's "Vis tilladelser"). */}
          <div className="flex flex-col gap-[10px]">
            <Button pill type="button" onClick={() => setShowPermissions((shown) => !shown)} aria-expanded={showPermissions}>
              {showPermissions ? "Skjul tilladelser" : "Vis tilladelser"}
            </Button>
            <Button pill type="button" onClick={() => setShowSettings((shown) => !shown)} aria-expanded={showSettings}>
              {showSettings ? "Skjul indstillinger" : "Vis indstillinger"}
            </Button>
          </div>
        </TileCard>

        <div ref={permissionsRef} className={showPermissions ? "" : "hidden"}>
          <RettighederSettings
            heading=""
            ref={rettighederRef}
            table="department_settings"
            scopeColumn="department_id"
            scopeId={afdelingId}
            deferSave
            onDirtyChange={setRettighederDirty}
          />
        </div>
        <div ref={settingsRef} className={showSettings ? "" : "hidden"}>
          <StandardSettings
            heading=""
            actionsContainer={actionsContainer}
            table="department_settings"
            scopeColumn="department_id"
            scopeId={afdelingId}
            settings={indstillingerSettings}
            deferSave
            extraDirty={rettighederDirty || afdelingsoplysningerDirty}
            onExtraCommit={async () => {
              const deptResult = await commitAfdelingsoplysninger();
              if (deptResult.error) return deptResult;
              const result = (await rettighederRef.current?.save()) ?? { error: null };
              if (!result.error) onSaved?.();
              return result;
            }}
            onExtraRevert={() => {
              revertAfdelingsoplysninger();
              rettighederRef.current?.revert();
            }}
          />
        </div>
    </>
  );
}
