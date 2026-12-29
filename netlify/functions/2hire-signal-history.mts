// Netlify Function backing TestCenterPage.tsx's "Signalhistorik" section
// (sysadm-only): reads the past values of one generic or specific 2hire
// signal for one vehicle in a time range, straight from 2hire's "Retrieve
// signals history" endpoint (POST /api/v1/signals — see twoHireClient.ts's
// fetchSignalHistory). Read-only: nothing is written to vehicle_signal_history
// or vehicle_signals_latest.
//
// Body: { plate, kind, signal, fromIso, toIso } for the newest page of a
// range, or { plate, kind, signal, page } for the next, older page (the token
// from the previous answer's nextPage). The plate is sent again with a page
// token because it picks the 2hire credential: the vehicle lives in its own
// costumer's sub-account (resolveTwoHireCredentials), same as
// 2hire-read-signal.mts. kind/signal pick which readings to return from the
// page.
//
// Answer: the readings (newest first, timestamps as ISO), the next page token
// (null on the last page) and the exact request sent to 2hire (no
// credentials in it — the token travels in a header).
import { getAdminClient } from "./_shared/adminClient.js";
import { requireSysadm } from "./_shared/serverAuth.js";
import {
  fetchSignalHistory,
  getSignalHistoryUrl,
  TwoHireRequestRejectedError,
  type TwoHireSignalHistoryRequest,
} from "./_shared/twoHireClient.js";
import { resolveTwoHireCredentials, twoHireErrorStatus } from "./_shared/twoHireCredentials.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";

/** What a plate may contain — interpolated into an ilike filter, so no PostgREST filter syntax (see 2hire-raw-command.mts's PLATE_PATTERN). */
const PLATE_PATTERN = /^[\p{L}\p{N} ]+$/u;
/** 2hire signal names are snake_case identifiers (distance_covered, trip_detected, …). */
const SIGNAL_PATTERN = /^[A-Za-z0-9_-]+$/;

type HistoryBody = {
  plate?: string;
  kind?: string;
  signal?: string;
  fromIso?: string;
  toIso?: string;
  page?: string;
};

const functionHandler = async (req: Request) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authResult = await requireSysadm(req);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }

  const body = (await req.json().catch(() => null)) as HistoryBody | null;
  const plate = body?.plate?.trim() ?? "";
  const signal = body?.signal?.trim() ?? "";
  const kind = body?.kind;
  const page = typeof body?.page === "string" && body.page !== "" ? body.page : null;
  if (!PLATE_PATTERN.test(plate)) {
    return json({ error: "Angiv en gyldig nummerplade (kun bogstaver, tal og mellemrum)." }, 400);
  }
  if (kind !== "generic" && kind !== "specific") {
    return json({ error: 'kind skal være "generic" eller "specific".' }, 400);
  }
  if (!SIGNAL_PATTERN.test(signal)) {
    return json({ error: "Angiv et gyldigt signalnavn (f.eks. distance_covered)." }, 400);
  }
  const fromMs = page ? NaN : Date.parse(body?.fromIso ?? "");
  const toMs = page ? NaN : Date.parse(body?.toIso ?? "");
  if (!page && (Number.isNaN(fromMs) || Number.isNaN(toMs) || fromMs >= toMs)) {
    return json({ error: "Angiv et gyldigt tidsrum (Fra skal være før Til)." }, 400);
  }

  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) {
    return json({ error: adminClientResult.error }, adminClientResult.status);
  }
  const { admin } = adminClientResult;

  const { data: vehicles, error: vehicleError } = await admin
    .from("vehicle_profiles")
    .select("vehicle_id, number_plate, costumer_id")
    .ilike("number_plate", plate)
    .returns<{ vehicle_id: string; number_plate: string | null; costumer_id: string | null }[]>();
  if (vehicleError) {
    return json({ error: `Kunne ikke slå nummerpladen op: ${vehicleError.message}` }, 500);
  }
  if (!vehicles || vehicles.length === 0) {
    return json({ error: `Intet køretøj fundet med nummerplade "${plate}".` }, 404);
  }
  if (vehicles.length > 1) {
    return json({ error: `Flere køretøjer har nummerplade "${plate}".` }, 409);
  }
  const vehicle = vehicles[0];

  const historyRequest: TwoHireSignalHistoryRequest = page
    ? { page }
    : { ids: [vehicle.vehicle_id], signals: { [kind]: [signal] }, from: fromMs, to: toMs };
  let request = `POST ${getSignalHistoryUrl()} ${JSON.stringify(historyRequest)}`;

  try {
    // allowMirror: a read only (see twoHireCredentials.ts).
    const credentials = await resolveTwoHireCredentials(admin, { costumerId: vehicle.costumer_id, vehicleId: vehicle.vehicle_id, allowMirror: true });
    request = `POST ${getSignalHistoryUrl(credentials)} ${JSON.stringify(historyRequest)}`;
    const result = await fetchSignalHistory(historyRequest, credentials);
    const readings = (result.data[vehicle.vehicle_id]?.[kind]?.[signal] ?? [])
      .filter((reading) => typeof reading?.timestamp === "number")
      .sort((a, b) => b.timestamp - a.timestamp)
      .map((reading) => ({ timestamp: new Date(reading.timestamp).toISOString(), data: reading.data ?? null }));

    return json(
      {
        vehicleId: vehicle.vehicle_id,
        numberPlate: vehicle.number_plate,
        kind,
        signal,
        request,
        readings,
        nextPage: result.nextPageToken,
      },
      200,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ukendt fejl.";
    // A request 2hire turned down (bad signal name, expired page token) is a
    // user mistake: 400, not reported to support.
    const status = error instanceof TwoHireRequestRejectedError ? 400 : twoHireErrorStatus(error);
    return json({ error: message, request }, status);
  }
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("2hire-signal-history", functionHandler);
