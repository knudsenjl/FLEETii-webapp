// Test center ("/test-center", sysadm-only — see App.tsx's requireRole=
// "sysadm" on this route; formerly "/2hire-command"). Collects the tools used
// for testing, top to bottom:
//   - Testdata: "Seed Test Reservations" (seed-test-bookings.mts — moved here
//     2026-09-27 from the round flask icon that used to sit in PageHeader's
//     top pane) and "Seed Vehicle Health Data" (seed-vehicle-health.mts —
//     fake 2hire signals showing every vehicle-health outcome). Both are
//     shown only in test mode (isTestMode below) and ask for confirmation
//     first (SEED_CONFIRM_MESSAGE); the real boundary against writing test
//     data into production is server-side, see
//     netlify/functions/_shared/testDataGuard.ts.
//   - 2hire kommando: type an arbitrary 2hire Adapter API request ("METODE
//     /sti", e.g. "POST /api/v1/vehicle/{AB12345}/command/generic/locate")
//     and see the raw JSON response — see 2hire-raw-command.mts for the
//     request/placeholder-substitution logic. A "{plate}" token anywhere in
//     the command is resolved server-side to that vehicle's real 2hire
//     vehicle_id.
//   - Signalværdi: read the current value of one generic/specific signal
//     for one vehicle (by number plate) straight from 2hire — see
//     2hire-read-signal.mts. Read-only, nothing is saved, so unlike Testdata
//     it is deliberately NOT behind isTestMode: in production it reads the
//     real fleet (getTwoHireBaseUrl picks adapter.2hire.io there).
//   - Signalhistorik: past values of one generic/specific signal for one
//     vehicle in a time range, from 2hire's "Retrieve signals history"
//     endpoint — see 2hire-signal-history.mts. Newest page first; "Hent
//     ældre" follows 2hire's page token. Read-only, like Signalværdi, so also
//     available in production.
//   - Signal-backfill: see 2hire-backfill-vehicle-signals.mts.
// This page is a thin form around those Functions, no business logic of its
// own.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { PageSection } from "../components/PageSection";
import { SectionHeading } from "../components/SectionHeading";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { callFunction } from "../lib/callFunction";
import { danishLocalToUtcIso, formatDanishDateTime, utcToDanishParts } from "../lib/time";
import { useWideLayoutActive } from "../hooks/useWideLayout";

/** True unless VITE_DATA_SOURCE is explicitly the real production adaptor — same "anything else is the safe/test default" convention as twoHireClient.ts's own reading of this var server-side. Only decides whether the Testdata buttons are shown; the Functions re-check server-side. */
const isTestMode =
  import.meta.env.VITE_DATA_SOURCE !== "2hire-production-adaptor";

/** The confirmation every seed button asks for before writing simulated data (user wording, 2026-09-27). Confirming sends { confirmed: true }, which the seed Functions require. */
const SEED_CONFIRM_MESSAGE =
  "Denne funktion vil generere simulerede data i databasen. Er du sikker på, at du ønsker at tilføje simulerede data til databasen?";

/** One vehicle's fake-signal scenario, as returned by seed-vehicle-health.mts. */
type SeededScenario = {
  vehicle: string;
  costumer: string;
  scenario: string;
  expected: string;
};

/** The shape 2hire-raw-command.mts always resolves to on a 200 — either this or {error} (see handleExecute). */
type RawCommandResult = {
  requestUrl: string;
  status: number;
  ok: boolean;
  result: unknown;
};

/** The shape 2hire-read-signal.mts resolves to on a 200 — either this or {error} (see handleReadSignal). */
type SignalReadResult = {
  vehicleId: string;
  numberPlate: string | null;
  kind: "generic" | "specific";
  signal: string;
  /** The request as sent to 2hire ("GET https://…/signal/generic/…"). Also present next to {error} when the lookup failed at 2hire — absent when it failed before any request was made (bad input, unknown plate). */
  request?: string;
  found: boolean;
  data: Record<string, unknown> | null;
  timestamp: string | null;
};

/** The shape 2hire-signal-history.mts resolves to on a 200 — either this or {error, request?} (see handleReadHistory). */
type SignalHistoryResult = {
  vehicleId: string;
  numberPlate: string | null;
  kind: "generic" | "specific";
  signal: string;
  /** The request as sent to 2hire ("POST https://…/api/v1/signals {…}"). */
  request: string;
  /** Newest first; timestamp is an ISO instant. */
  readings: { timestamp: string; data: Record<string, unknown> | null }[];
  /** 2hire's token for the next, older page; null on the last page. */
  nextPage: string | null;
};

/** A UTC instant as the "YYYY-MM-DDTHH:MM" Danish wall-clock value a datetime-local input shows. */
function toDanishInputValue(iso: string): string {
  const { date, time } = utcToDanishParts(iso);
  return `${date}T${time}`;
}

/** A datetime-local value ("YYYY-MM-DDTHH:MM"), always read as Danish time, as a UTC ISO instant; null if incomplete. */
function danishInputToUtcIso(value: string): string | null {
  const [date, time] = value.split("T");
  return date && time ? danishLocalToUtcIso(date, time) : null;
}

/** A reading's time as Danish "date HH:MM:SS" — seconds matter here, readings can be seconds apart (seconds are the same in UTC and Danish time). */
function formatReadingTime(iso: string): string {
  const seconds = String(new Date(iso).getUTCSeconds()).padStart(2, "0");
  return `${formatDanishDateTime(iso)}:${seconds}`;
}

/** Signal names offered as suggestions in the Signalværdi form — the ones this app already tracks (see 2hire-backfill-vehicle-signals.mts). Any other name can still be typed. */
const SIGNAL_SUGGESTIONS = {
  generic: ["distance_covered", "autonomy_percentage", "autonomy_meters", "position", "online"],
  specific: ["trip_detected", "external_voltage"],
} as const;

/** The shape 2hire-backfill-vehicle-signals.mts always resolves to on a 200 — either this or {error} (see handleBackfill). */
type BackfillResult = {
  dryRun: boolean;
  totalVehicles: number;
  signalsChecked: string[];
  missingCount: number;
  applied: number;
  noData: number;
  failedCount: number;
  failures: {
    vehicleId: string;
    numberPlate: string | null;
    signal: string;
    error: string;
  }[];
};

/** The sysadm test center ("/test-center"): see the comment at the top of this file. */
export function TestCenterPage() {
  /** Wide format chosen on a wide screen (useWideLayout.ts): restore this page's wide-screen layout details from before the mobile-first change. */
  const wide = useWideLayoutActive();
  const navigate = useNavigate();
  const [command, setCommand] = useState(
    "POST /api/v1/vehicle/{AB12345}/command/generic/locate",
  );
  const [body, setBody] = useState("");
  const [isExecuting, setIsExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RawCommandResult | null>(null);

  const [signalPlate, setSignalPlate] = useState("");
  const [signalKind, setSignalKind] = useState<"generic" | "specific">(
    "generic",
  );
  const [signalName, setSignalName] = useState("distance_covered");
  const [isReadingSignal, setIsReadingSignal] = useState(false);
  const [signalError, setSignalError] = useState<string | null>(null);
  /** The request 2hire-read-signal.mts sent to 2hire when the lookup failed, shown under the error; null when no request was made. */
  const [signalErrorRequest, setSignalErrorRequest] = useState<string | null>(
    null,
  );
  const [signalResult, setSignalResult] = useState<SignalReadResult | null>(
    null,
  );

  const [historyPlate, setHistoryPlate] = useState("");
  const [historyKind, setHistoryKind] = useState<"generic" | "specific">("generic");
  const [historySignal, setHistorySignal] = useState("online");
  /** Fra/Til as Danish datetime-local values; default: the last 24 hours. */
  const [historyFrom, setHistoryFrom] = useState(() => toDanishInputValue(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()));
  const [historyTo, setHistoryTo] = useState(() => toDanishInputValue(new Date().toISOString()));
  const [isReadingHistory, setIsReadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  /** The request sent to 2hire when the lookup failed there; null when no request was made. */
  const [historyErrorRequest, setHistoryErrorRequest] = useState<string | null>(null);
  /** The pages read so far, merged: readings appended page by page, request/nextPage from the latest page. */
  const [historyResult, setHistoryResult] = useState<SignalHistoryResult | null>(null);

  const [isBackfilling, setIsBackfilling] = useState(false);
  const [backfillError, setBackfillError] = useState<string | null>(null);
  const [backfillResult, setBackfillResult] = useState<BackfillResult | null>(
    null,
  );

  /** Which seed is waiting for the user's answer in the confirmation dialog, or null when none is open. */
  const [confirmingSeed, setConfirmingSeed] = useState<"bookings" | "health" | null>(null);
  const [seedingBookings, setSeedingBookings] = useState(false);
  const [bookingSeedMessage, setBookingSeedMessage] = useState<string | null>(
    null,
  );
  const [seedingHealth, setSeedingHealth] = useState(false);
  const [healthSeedError, setHealthSeedError] = useState<string | null>(null);
  const [healthScenarios, setHealthScenarios] = useState<
    SeededScenario[] | null
  >(null);

  /** Calls seed-test-bookings.mts to give every department a handful of realistic bookings (a sysadm seeds every costumer's departments), then shows a one-line summary. */
  const handleSeedTestBookings = async () => {
    setSeedingBookings(true);
    setBookingSeedMessage(null);
    try {
      const response = await callFunction<{
        created?: { department: string; count: number }[];
        skipped?: { department: string; reason: string }[];
      }>("seed-test-bookings", { body: { confirmed: true } });
      if (!response.ok) {
        setBookingSeedMessage(
          response.data.error ?? "Kunne ikke oprette testreservationer.",
        );
        return;
      }
      const { created = [], skipped = [] } = response.data;
      const total = created.reduce((sum, d) => sum + d.count, 0);
      setBookingSeedMessage(
        `${total} testreservationer oprettet i ${created.length} afdelinger` +
          (skipped.length > 0
            ? ` (${skipped.length} afdeling(er) sprunget over).`
            : "."),
      );
    } catch {
      setBookingSeedMessage("Kunne ikke kontakte serveren. Prøv igen senere.");
    } finally {
      setSeedingBookings(false);
    }
  };

  /** Calls seed-vehicle-health.mts, which gives every vehicle one of 10 fake-signal scenarios, and lists which vehicle got which. */
  const handleSeedVehicleHealth = async () => {
    setSeedingHealth(true);
    setHealthSeedError(null);
    setHealthScenarios(null);
    try {
      const response = await callFunction<{ scenarios: SeededScenario[] }>(
        "seed-vehicle-health",
        { body: { confirmed: true } },
      );
      if (!response.ok) {
        setHealthSeedError(
          response.data.error ?? "Kunne ikke oprette testdata.",
        );
        return;
      }
      setHealthScenarios(response.data.scenarios);
    } catch {
      setHealthSeedError("Kunne ikke kontakte serveren. Prøv igen senere.");
    } finally {
      setSeedingHealth(false);
    }
  };

  const handleExecute = async () => {
    setIsExecuting(true);
    setError(null);
    setResult(null);

    try {
      const response = await callFunction("2hire-raw-command", {
        body: { command, body: body.trim() || undefined },
      });
      if (!response.ok) {
        const failure = response.data as { error?: string } | null;
        setError(failure?.error ?? "Kommandoen fejlede.");
        return;
      }
      setResult(response.data as RawCommandResult);
    } catch {
      setError("Kunne ikke kontakte serveren. Prøv igen senere.");
    } finally {
      setIsExecuting(false);
    }
  };

  /** Reads one signal's current value for one vehicle via 2hire-read-signal.mts (read-only — nothing is saved). */
  const handleReadSignal = async () => {
    setIsReadingSignal(true);
    setSignalError(null);
    setSignalErrorRequest(null);
    setSignalResult(null);

    try {
      const response = await callFunction<SignalReadResult>(
        "2hire-read-signal",
        {
          body: { plate: signalPlate, kind: signalKind, signal: signalName },
        },
      );
      if (!response.ok) {
        setSignalError(response.data.error ?? "Signalopslaget fejlede.");
        setSignalErrorRequest(response.data.request ?? null);
        return;
      }
      setSignalResult(response.data);
    } catch {
      setSignalError("Kunne ikke kontakte serveren. Prøv igen senere.");
    } finally {
      setIsReadingSignal(false);
    }
  };

  /**
   * Reads signal history via 2hire-signal-history.mts (read-only). Without
   * `page`: the newest page of the chosen range, replacing any earlier
   * result. With `page` ("Hent ældre"): the next, older page for the same
   * vehicle and signal, appended to the readings already shown.
   */
  const handleReadHistory = async (page?: string) => {
    const fromIso = danishInputToUtcIso(historyFrom);
    const toIso = danishInputToUtcIso(historyTo);
    if (!page && (!fromIso || !toIso)) {
      setHistoryError("Udfyld både Fra og Til.");
      return;
    }
    setIsReadingHistory(true);
    setHistoryError(null);
    setHistoryErrorRequest(null);
    if (!page) setHistoryResult(null);

    // A next page belongs to the vehicle and signal of the result shown, not to whatever the form says now.
    const query = page && historyResult
      ? { plate: historyResult.numberPlate ?? historyPlate, kind: historyResult.kind, signal: historyResult.signal, page }
      : { plate: historyPlate, kind: historyKind, signal: historySignal, fromIso, toIso };
    try {
      const response = await callFunction<SignalHistoryResult>("2hire-signal-history", { body: query });
      if (!response.ok) {
        setHistoryError(response.data.error ?? "Opslaget i signalhistorikken fejlede.");
        setHistoryErrorRequest(response.data.request ?? null);
        return;
      }
      const next = response.data;
      setHistoryResult((previous) =>
        page && previous ? { ...next, readings: [...previous.readings, ...next.readings] } : next,
      );
    } catch {
      setHistoryError("Kunne ikke kontakte serveren. Prøv igen senere.");
    } finally {
      setIsReadingHistory(false);
    }
  };

  /** Triggers the one-off signal-backfill Function (see 2hire-backfill-vehicle-signals.mts's own doc comment) — dryRun previews without writing, an explicit real run does. */
  const handleBackfill = async (dryRun: boolean) => {
    if (
      !dryRun &&
      !window.confirm(
        "Dette skriver rigtige signal-værdier for HELE flåden. Fortsæt?",
      )
    )
      return;

    setIsBackfilling(true);
    setBackfillError(null);
    setBackfillResult(null);

    try {
      const response = await callFunction("2hire-backfill-vehicle-signals", {
        body: { dryRun },
      });
      if (!response.ok) {
        const failure = response.data as { error?: string } | null;
        setBackfillError(failure?.error ?? "Backfill fejlede.");
        return;
      }
      setBackfillResult(response.data as BackfillResult);
    } catch {
      setBackfillError("Kunne ikke kontakte serveren. Prøv igen senere.");
    } finally {
      setIsBackfilling(false);
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="Testcenter"
        hideAfdeling
        kundeNavigate={{
          onSelect: (costumerId) => navigate(`/costumer-details/${costumerId}`),
        }}
      />

      {/* Separate cards (Testcenter, 2hire kommando, Signalværdi, Signal-backfill), each only as tall as its content, in one scrolling column. */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
        {isTestMode && (
          <PageSection grow={false} className="gap-4">
            <div>
              {/* No second heading: the page title in the top bar says it (user request 2026-12-23). */}
              <p className="text-sm text-brand-600">
                "Seed Test Reservations" opretter 3-7 tilfældige reservationer i
                hver afdeling (plus én uden sluttidspunkt).
                <br />
                "Seed Vehicle Health Data" giver hvert køretøj falske 2hire-signaler, så alle udfald
                af køretøjets sundhedsmærke (intet, gult, rødt) kan ses i
                køretøjsoversigten. Tiderne regnes fra nu — kør igen for at
                opfriske dem.
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setConfirmingSeed("bookings")}
                disabled={seedingBookings}
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {seedingBookings ? "Opretter…" : "Seed Test Reservations"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingSeed("health")}
                disabled={seedingHealth}
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {seedingHealth ? "Opretter…" : "Seed Vehicle Health Data"}
              </button>
            </div>

            {bookingSeedMessage && (
              <p className="text-sm text-brand-700">{bookingSeedMessage}</p>
            )}
            {healthSeedError && (
              <p className="text-sm text-red-600">{healthSeedError}</p>
            )}
            {healthScenarios && (
              <div className="max-h-72 overflow-auto rounded-lg border border-brand-100">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-brand-50 text-brand-700">
                    <tr>
                      <th className="px-2 py-1 font-semibold">Kunde</th>
                      <th className="px-2 py-1 font-semibold">Køretøj</th>
                      <th className="px-2 py-1 font-semibold">Scenarie</th>
                      <th className="px-2 py-1 font-semibold">
                        Forventet mærke
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-brand-100 text-brand-900">
                    {healthScenarios.map((row) => (
                      <tr key={`${row.costumer}-${row.vehicle}`}>
                        <td className="px-2 py-1">{row.costumer}</td>
                        <td className="px-2 py-1">{row.vehicle}</td>
                        <td className="px-2 py-1">{row.scenario}</td>
                        <td className="px-2 py-1">{row.expected}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </PageSection>
        )}

        <PageSection grow={false} className="gap-4">
          <div>
            <SectionHeading>
              2hire kommando (Kun til testformål - fjernes når test er
              overstået)
            </SectionHeading>
            <p className="mt-1 text-sm text-brand-600">
              Skriv en 2hire-forespørgsel som "METODE /sti", f.eks.{" "}
              <code className="rounded bg-brand-50 px-1 py-0.5 text-xs">
                POST /api/v1/vehicle/{"{AB12345}"}/command/generic/locate
              </code>
              . Nummerplader i tuborg-klammer ({"{...}"}) slås automatisk op og
              erstattes med køretøjets 2hire vehicle_id. Stien behøver ikke
              starte med "/" — den lægges så oveni 2hires normale adapter-host.
              Skriv i stedet en fuld URL (f.eks.{" "}
              <code className="rounded bg-brand-50 px-1 py-0.5 text-xs">
                https://e2e.adapter.2hire.io/devices
              </code>
              ) for at ramme et andet 2hire-host, f.eks. e2e/simulations-hosten.
            </p>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="twohire-command"
              className="text-sm font-medium text-brand-700"
            >
              Kommando
            </label>
            <input
              id="twohire-command"
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              spellCheck={false}
              className="rounded-lg border border-brand-200 px-3 py-2 font-mono text-sm text-brand-900 focus:border-brand-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="twohire-body"
              className="text-sm font-medium text-brand-700"
            >
              Body (JSON, valgfri)
            </label>
            <textarea
              id="twohire-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={4}
              spellCheck={false}
              placeholder="{}"
              className="rounded-lg border border-brand-200 px-3 py-2 font-mono text-sm text-brand-900 focus:border-brand-500 focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => void handleExecute()}
            disabled={isExecuting || !command.trim()}
            className={`w-full rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50 ${wide ? "sm:w-auto" : ""}`}
          >
            {isExecuting ? "Udfører…" : "Udfør"}
          </button>

          {error && <p className="text-sm text-red-600">{error}</p>}

          {result && (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-brand-600">
                <span className="font-medium">{result.requestUrl}</span> →{" "}
                <span
                  className={
                    result.ok
                      ? "font-medium text-green-700"
                      : "font-medium text-red-600"
                  }
                >
                  {result.status}
                </span>
              </p>
              <pre className="max-h-96 overflow-auto rounded-lg border border-brand-100 bg-brand-50 p-3 text-xs text-brand-900">
                {JSON.stringify(result.result, null, 2)}
              </pre>
            </div>
          )}
        </PageSection>

        <PageSection grow={false} className="gap-4">
          <div>
            <SectionHeading>Signalværdi</SectionHeading>
            <p className="mt-1 text-sm text-brand-600">
              Henter den aktuelle værdi af ét generic- eller specific-signal for
              ét køretøj direkte fra 2hire (med kundens egen 2hire-adgang).
              Intet gemmes i databasen.
            </p>
          </div>

          <div className={`flex flex-col gap-3 ${wide ? "sm:flex-row sm:items-end" : ""}`}>
            <div className="flex flex-col gap-1">
              <label
                htmlFor="signal-plate"
                className="text-sm font-medium text-brand-700"
              >
                Nummerplade
              </label>
              <input
                id="signal-plate"
                type="text"
                value={signalPlate}
                onChange={(e) => setSignalPlate(e.target.value)}
                placeholder="AB12345"
                spellCheck={false}
                className="rounded-lg border border-brand-200 px-3 py-2 font-mono text-sm text-brand-900 focus:border-brand-500 focus:outline-none"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label
                htmlFor="signal-kind"
                className="text-sm font-medium text-brand-700"
              >
                Type
              </label>
              <select
                id="signal-kind"
                value={signalKind}
                onChange={(e) =>
                  setSignalKind(e.target.value as "generic" | "specific")
                }
                className="rounded-lg border border-brand-200 px-3 py-2 text-sm text-brand-900 focus:border-brand-500 focus:outline-none"
              >
                <option value="generic">generic</option>
                <option value="specific">specific</option>
              </select>
            </div>
            <div className="flex flex-1 flex-col gap-1">
              <label
                htmlFor="signal-name"
                className="text-sm font-medium text-brand-700"
              >
                Signal
              </label>
              <input
                id="signal-name"
                type="text"
                list="signal-suggestions"
                value={signalName}
                onChange={(e) => setSignalName(e.target.value)}
                spellCheck={false}
                className="rounded-lg border border-brand-200 px-3 py-2 font-mono text-sm text-brand-900 focus:border-brand-500 focus:outline-none"
              />
              <datalist id="signal-suggestions">
                {SIGNAL_SUGGESTIONS[signalKind].map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <button
              type="button"
              onClick={() => void handleReadSignal()}
              disabled={
                isReadingSignal || !signalPlate.trim() || !signalName.trim()
              }
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isReadingSignal ? "Henter…" : "Hent værdi"}
            </button>
          </div>

          {signalError && (
            <div className="flex flex-col gap-1 text-sm text-red-600">
              <p>{signalError}</p>
              {signalErrorRequest && (
                <p className="break-all font-mono text-xs">
                  Forespørgsel til 2hire: {signalErrorRequest}
                </p>
              )}
            </div>
          )}

          {signalResult && (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-brand-600">
                <span className="font-medium">
                  {signalResult.numberPlate ?? signalResult.vehicleId}
                </span>{" "}
                · {signalResult.kind}/{signalResult.signal} ·{" "}
                {signalResult.found && signalResult.timestamp ? (
                  <span className="font-medium text-green-700">
                    {formatDanishDateTime(signalResult.timestamp)}
                  </span>
                ) : (
                  <span className="font-medium text-red-600">
                    Ingen værdi hos 2hire
                  </span>
                )}
              </p>
              {!signalResult.found && signalResult.request && (
                <p className="break-all font-mono text-xs text-red-600">
                  Forespørgsel til 2hire: {signalResult.request}
                </p>
              )}
              {signalResult.found && (
                <pre className="max-h-96 overflow-auto rounded-lg border border-brand-100 bg-brand-50 p-3 text-xs text-brand-900">
                  {JSON.stringify(signalResult.data, null, 2)}
                </pre>
              )}
            </div>
          )}
        </PageSection>

        <PageSection grow={false} className="gap-4">
          <div>
            <SectionHeading>Signalhistorik</SectionHeading>
            <p className="mt-1 text-sm text-brand-600">
              Henter tidligere værdier af ét generic- eller specific-signal for
              ét køretøj i et tidsrum (dansk tid) direkte fra 2hire. Nyeste
              først; "Hent ældre" henter næste side. Intet gemmes i databasen.
            </p>
          </div>

          <div className={`flex flex-col gap-3 ${wide ? "sm:flex-row sm:flex-wrap sm:items-end" : ""}`}>
            <div className="flex flex-col gap-1">
              <label htmlFor="history-plate" className="text-sm font-medium text-brand-700">
                Nummerplade
              </label>
              <input
                id="history-plate"
                type="text"
                value={historyPlate}
                onChange={(e) => setHistoryPlate(e.target.value)}
                placeholder="AB12345"
                spellCheck={false}
                className="rounded-lg border border-brand-200 px-3 py-2 font-mono text-sm text-brand-900 focus:border-brand-500 focus:outline-none"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="history-kind" className="text-sm font-medium text-brand-700">
                Type
              </label>
              <select
                id="history-kind"
                value={historyKind}
                onChange={(e) => setHistoryKind(e.target.value as "generic" | "specific")}
                className="rounded-lg border border-brand-200 px-3 py-2 text-sm text-brand-900 focus:border-brand-500 focus:outline-none"
              >
                <option value="generic">generic</option>
                <option value="specific">specific</option>
              </select>
            </div>
            <div className="flex flex-1 flex-col gap-1">
              <label htmlFor="history-signal" className="text-sm font-medium text-brand-700">
                Signal
              </label>
              <input
                id="history-signal"
                type="text"
                list="history-signal-suggestions"
                value={historySignal}
                onChange={(e) => setHistorySignal(e.target.value)}
                spellCheck={false}
                className="rounded-lg border border-brand-200 px-3 py-2 font-mono text-sm text-brand-900 focus:border-brand-500 focus:outline-none"
              />
              <datalist id="history-signal-suggestions">
                {SIGNAL_SUGGESTIONS[historyKind].map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="history-from" className="text-sm font-medium text-brand-700">
                Fra
              </label>
              <input
                id="history-from"
                type="datetime-local"
                value={historyFrom}
                onChange={(e) => setHistoryFrom(e.target.value)}
                className="rounded-lg border border-brand-200 px-3 py-2 text-sm text-brand-900 focus:border-brand-500 focus:outline-none"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="history-to" className="text-sm font-medium text-brand-700">
                Til
              </label>
              <input
                id="history-to"
                type="datetime-local"
                value={historyTo}
                onChange={(e) => setHistoryTo(e.target.value)}
                className="rounded-lg border border-brand-200 px-3 py-2 text-sm text-brand-900 focus:border-brand-500 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleReadHistory()}
              disabled={isReadingHistory || !historyPlate.trim() || !historySignal.trim()}
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isReadingHistory && !historyResult ? "Henter…" : "Hent historik"}
            </button>
          </div>

          {historyError && (
            <div className="flex flex-col gap-1 text-sm text-red-600">
              <p>{historyError}</p>
              {historyErrorRequest && (
                <p className="break-all font-mono text-xs">Forespørgsel til 2hire: {historyErrorRequest}</p>
              )}
            </div>
          )}

          {historyResult && (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-brand-600">
                <span className="font-medium">{historyResult.numberPlate ?? historyResult.vehicleId}</span> ·{" "}
                {historyResult.kind}/{historyResult.signal} · {historyResult.readings.length}{" "}
                {historyResult.readings.length === 1 ? "måling" : "målinger"}
                {historyResult.nextPage ? " (flere findes)" : ""}
              </p>
              <p className="break-all font-mono text-xs text-brand-500">Seneste forespørgsel: {historyResult.request}</p>
              {historyResult.readings.length === 0 ? (
                <p className="text-sm font-medium text-red-600">Ingen målinger i tidsrummet hos 2hire</p>
              ) : (
                <div className="max-h-96 overflow-auto rounded-lg border border-brand-100">
                  <table className="w-full text-left text-xs text-brand-900">
                    <thead className="sticky top-0 bg-brand-50 text-brand-600">
                      <tr>
                        <th className="px-3 py-2 font-medium">Tidspunkt</th>
                        <th className="px-3 py-2 font-medium">Værdi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyResult.readings.map((reading, index) => (
                        <tr key={`${reading.timestamp}-${index}`} className="border-t border-brand-100">
                          <td className="whitespace-nowrap px-3 py-1.5">{formatReadingTime(reading.timestamp)}</td>
                          <td className="break-all px-3 py-1.5 font-mono">{JSON.stringify(reading.data)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {historyResult.nextPage && (
                <button
                  type="button"
                  onClick={() => void handleReadHistory(historyResult.nextPage ?? undefined)}
                  disabled={isReadingHistory}
                  className="self-start rounded-lg border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isReadingHistory ? "Henter…" : "Hent ældre"}
                </button>
              )}
            </div>
          )}
        </PageSection>

        <PageSection grow={false} className="gap-4">
          <div>
            <SectionHeading>Signal-backfill</SectionHeading>
            <p className="mt-1 text-sm text-brand-600">
              Engangsopgave: henter
              distance_covered/autonomy_percentage/autonomy_meters/position/online
              (generic) og trip_detected/external_voltage (specific) direkte fra 2hire for
              ethvert køretøj, der endnu ikke har en
              vehicle_signals_latest-række for det pågældende signal, og gemmer
              i både vehicle_signal_history og vehicle_signals_latest. Kør altid
              "Preview" først.
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleBackfill(true)}
              disabled={isBackfilling}
              className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isBackfilling ? "Kører…" : "Preview (dry run)"}
            </button>
            <button
              type="button"
              onClick={() => void handleBackfill(false)}
              disabled={isBackfilling}
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isBackfilling ? "Kører…" : "Kør for virkelig"}
            </button>
          </div>

          {backfillError && (
            <p className="text-sm text-red-600">{backfillError}</p>
          )}

          {backfillResult && (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-brand-600">
                <span
                  className={
                    backfillResult.dryRun
                      ? "font-medium text-brand-700"
                      : "font-medium text-green-700"
                  }
                >
                  {backfillResult.dryRun
                    ? "DRY RUN — intet skrevet"
                    : "Skrevet"}
                </span>{" "}
                · {backfillResult.totalVehicles} køretøjer ·{" "}
                {backfillResult.missingCount} manglende signaler ·{" "}
                {backfillResult.applied} fundet · {backfillResult.noData} ingen
                data hos 2hire · {backfillResult.failedCount} fejlede
              </p>
              {backfillResult.failures.length > 0 && (
                <pre className="max-h-64 overflow-auto rounded-lg border border-brand-100 bg-brand-50 p-3 text-xs text-brand-900">
                  {JSON.stringify(backfillResult.failures, null, 2)}
                </pre>
              )}
            </div>
          )}
        </PageSection>
      </div>

      {confirmingSeed && (
        <ConfirmDialog
          message={SEED_CONFIRM_MESSAGE}
          onCancel={() => setConfirmingSeed(null)}
          onConfirm={() => {
            const seed = confirmingSeed;
            setConfirmingSeed(null);
            void (seed === "bookings" ? handleSeedTestBookings() : handleSeedVehicleHealth());
          }}
        />
      )}
    </PageShell>
  );
}
