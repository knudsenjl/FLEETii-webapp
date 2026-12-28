// Shared "bulk import from a file" page shape, used by ImportUsersPage.tsx
// (POSTs to bulk-import-users.mts) and ImportVehiclesPage.tsx (POSTs to
// bulk-import-vehicles.mts) — the two were near-identical 250-line pages
// differing only in wording, template filenames, the target function, and
// how a result count is pluralized in Danish. Both still render their own
// thin wrapper (own doc comment, own copy) and pass everything through
// props; this only owns the shared layout/fetch/file-picker mechanics.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useAuth } from "../contexts/AuthContext";
import { isSysadm as isSysadmRole } from "../lib/roles";
import { PageHeader } from "./PageHeader";
import { PageShell } from "./PageShell";
import { Button } from "./Button";
import { SheetPanel } from "./SheetPanel";
import { TileCard, StackedField } from "./TileCard";
import { STACKED_INPUT_CLASS } from "../lib/formStyles";
import { supabase } from "../lib/supabase";
import { callFunction } from "../lib/callFunction";

/**
 * Opens `url` in a new tab as plain text instead of letting the browser
 * download it. Browsers have no built-in renderer for text/csv (unlike
 * application/json or text/markdown, both of which display inline on their
 * own), so a plain <a href> to the CSV template triggers a download instead
 * of a preview. netlify.toml has a matching header rule forcing that path
 * to text/csv on the actually deployed site, but netlify dev proxies static
 * asset requests straight to Vite's own dev server for local testing, which
 * ignores netlify.toml entirely — so this fetch-and-reopen-as-a-blob
 * approach is what actually makes it work everywhere, dev included.
 */
async function openAsPlainText(url: string) {
  const response = await fetch(url);
  const text = await response.text();
  const blobUrl = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  window.open(blobUrl, "_blank", "noopener,noreferrer");
  // Revoking right after open() would race the new tab actually loading the
  // blob (window.open() returns before that navigation finishes) and could
  // leave it blank — a short delay is enough for the tab to have read it,
  // while still not leaking the blob indefinitely.
  setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
}

/** One row's outcome — matches both bulk-import-users.mts's and bulk-import-vehicles.mts's response shape (userId/orderId are never read here, so the type doesn't need to distinguish them). */
type ImportRowResult = { row: number; success: boolean; error?: string };
type ImportSummary = { results: ImportRowResult[]; successCount: number; failureCount: number };

export type BulkImportPageProps = {
  /** "Opret brugere fra fil" / "Opret køretøjer fra fil". */
  pageTitle: string;
  /** Netlify function name to POST to, e.g. "bulk-import-users". */
  endpoint: string;
  /** public/templates/bulk-import/ filename stem, e.g. "brugere"/"koretojer" — the CSV/JSON template links below are "{templateBaseName}-template.csv"/".json". */
  templateBaseName: string;
  /** Lowercase plural noun used in the button labels ("Brugere"/"Køretøjer" — capitalized since it starts the button text), the "Importerer …" status line, and the default error message. */
  nounPlural: string;
  /** Extra paragraph rendered right after the intro text (e.g. ImportVehiclesPage's "hvert køretøj oprettes som en afventende bestilling" caveat) — omitted entirely when not given. */
  introExtra?: ReactNode;
  /** Formats "{n} {noun} oprettet." for the result summary — the two pages pluralize their own noun differently ("bruger"/"brugere" vs. "køretøjsbestilling"/"køretøjsbestillinger"), so this is left to the caller rather than guessed from nounPlural. */
  formatResultNoun: (count: number) => string;
};

/**
 * Renders a bulk-import page: intro copy with CSV/JSON/README template
 * links, a sysadm-only Kunde picker (bulk-import-*.mts both require
 * one to be chosen explicitly for a platform-wide role — same pattern as
 * UserDetailsPage.tsx's "Ny bruger" form), two file-picker buttons (JSON/
 * CSV, pinned in the SheetPanel footer), and a per-row success/failure
 * summary card once the import completes.
 */
export function BulkImportPage({
  pageTitle,
  endpoint,
  templateBaseName,
  nounPlural,
  introExtra,
  formatResultNoun,
}: BulkImportPageProps) {
  const { profile, costumerId, afdelingId } = useAuth();
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);

  /** A sysadm has no costumerId of their own (platform-wide role) — the target function requires one to be chosen explicitly for them. Not shown for a regular admin, who always imports into their own costumerId. */
  const isSysadm = isSysadmRole(profile?.role);
  const [filterCostumerId, setFilterCostumerId] = useState(costumerId ?? "");

  /** A sysadm's Kunde starts as the Kunde the page was opened in (code review 2026-12-27, L14); the scope can resolve a moment after the first render, so it's taken over once while nothing is picked yet. */
  useEffect(() => {
    if (isSysadm && costumerId) setFilterCostumerId((current) => current || costumerId);
  }, [isSysadm, costumerId]);
  const [costumerOptions, setCostumerOptions] = useState<{ costumer_id: string; name: string }[]>([]);

  /** Loads every costumer for the Kunde picker — sysadm only. */
  useEffect(() => {
    if (!isSysadm) return;
    void supabase
      .from("costumers")
      .select("costumer_id, name")
      .order("name", { ascending: true })
      .returns<{ costumer_id: string; name: string }[]>()
      .then(({ data }) => setCostumerOptions(data ?? []));
  }, [isSysadm]);

  /** The costumer this import actually targets — the chosen Kunde for a sysadm (null until one's picked), otherwise the viewing admin's own costumerId. */
  const targetCostumerId = isSysadm ? filterCostumerId || null : costumerId;

  /** Where rows with a blank Afdeling go: the department this page was opened in, as long as it belongs to the costumer being imported into (a sysadm may have picked another Kunde). The server checks it again. */
  const defaultDepartmentId = afdelingId && (!isSysadm || filterCostumerId === costumerId) ? afdelingId : undefined;

  /**
   * Reads `file` and POSTs it to `endpoint`. costumerId is only consulted
   * server-side for a "sysadm" caller (a regular admin always
   * imports into their own costumer regardless of what's sent).
   */
  const handleFileChosen = async (file: File, format: "csv" | "json") => {
    setImporting(true);
    setRequestError(null);
    setSummary(null);

    try {
      const fileContent = await file.text();
      const response = await callFunction<ImportSummary>(endpoint, {
        body: { format, fileContent, costumerId: targetCostumerId ?? undefined, defaultDepartmentId },
      });

      const result = response.data;
      if (!response.ok) {
        setRequestError(result.error ?? `Kunne ikke importere ${nounPlural.toLowerCase()}.`);
        return;
      }
      setSummary(result);
    } catch {
      setRequestError("Kunne ikke kontakte serveren. Prøv igen senere.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <PageShell>
      <PageHeader
        title={pageTitle}
        titleAside={isSysadm ? <span className="shrink-0 text-xs whitespace-nowrap text-brand-500 italic">* skal udfyldes</span> : undefined}
      />

      {/*
        Redesign 2026-12-24 (Reservationsdetaljer look): the explanation with
        the template links in one card, the sysadm's Kunde picker in another,
        the result in a third once an import has run; the two file buttons
        (JSON · CSV) pinned in the footer within thumb reach.
      */}
      <SheetPanel
        footer={
          <div className="grid grid-cols-2 gap-[10px]">
            <Button pill type="button" disabled={importing || !targetCostumerId} onClick={() => jsonInputRef.current?.click()}>
              Vælg JSON-fil
            </Button>
            <Button pill type="button" disabled={importing || !targetCostumerId} onClick={() => csvInputRef.current?.click()}>
              Vælg CSV-fil
            </Button>
          </div>
        }
      >
        <TileCard>
          <p className="text-sm text-brand-900">
            Her kan du oprette en række {nounPlural.toLowerCase()} på én gang ved at give oplysninger om de nye{" "}
            {nounPlural.toLowerCase()} i en fil, enten i{" "}
            <button
              type="button"
              onClick={() => void openAsPlainText(`/templates/bulk-import/${templateBaseName}-template.csv`)}
              className="font-medium text-accent-700 underline"
            >
              CSV-format
            </button>{" "}
            eller{" "}
            <a
              href={`/templates/bulk-import/${templateBaseName}-template.json`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-accent-700 underline"
            >
              JSON-format
            </a>{" "}
            (tryk på formatet for at se et eksempel). Detaljer om formaterne står i{" "}
            <a href="/templates/bulk-import/README.md" target="_blank" rel="noopener noreferrer" className="font-medium text-accent-700 underline">
              README.md
            </a>
            .
          </p>
          {introExtra}
        </TileCard>

        {isSysadm && (
          // sysadm-only Kunde picker — the file buttons stay disabled until
          // one's chosen: there's no meaningful default costumer for a
          // platform-wide role.
          <TileCard>
            <StackedField label="Kunde *">
              <select
                required
                aria-required="true"
                value={filterCostumerId}
                onChange={(e) => setFilterCostumerId(e.target.value)}
                className={STACKED_INPUT_CLASS}
              >
                <option value="">Vælg kunde…</option>
                {costumerOptions.map((costumer) => (
                  <option key={costumer.costumer_id} value={costumer.costumer_id}>
                    {costumer.name}
                  </option>
                ))}
              </select>
            </StackedField>
          </TileCard>
        )}

        {/* Hidden native file pickers — the footer buttons forward their
            click to whichever matches the chosen format. Resetting .value in
            onChange (not after, since the handler is async) lets picking the
            exact same file twice in a row still fire another change event. */}
        <input
          ref={jsonInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void handleFileChosen(file, "json");
          }}
        />
        <input
          ref={csvInputRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void handleFileChosen(file, "csv");
          }}
        />

        {(importing || requestError || summary) && (
          <TileCard title="Resultat">
            {importing && <p className="text-sm text-brand-500">Importerer {nounPlural.toLowerCase()}…</p>}
            {requestError && <p className="text-sm text-red-700">{requestError}</p>}
            {summary && (
              <>
                <p className="text-sm text-brand-900">
                  {summary.successCount} af {formatResultNoun(summary.results.length)} oprettet.
                </p>
                {summary.failureCount > 0 && (
                  <ul className="list-disc space-y-0.5 pl-5 text-sm text-red-700">
                    {summary.results
                      .filter((r) => !r.success)
                      .map((r) => (
                        <li key={r.row}>
                          Række {r.row}: {r.error}
                        </li>
                      ))}
                  </ul>
                )}
              </>
            )}
          </TileCard>
        )}
      </SheetPanel>
    </PageShell>
  );
}
