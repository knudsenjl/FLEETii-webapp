// Netlify Function: looks up a vehicle's real-world data from MotorAPI
// (https://v1.motorapi.dk/doc/) by registration number or VIN — used by
// VehicleCreatePage.tsx's lookup button on the Køretøj row (a fixed,
// already-saved order's plate) and NewVehiclePage.tsx's identical button on
// its Nummerplade row (whatever plate is currently being typed into "Ny
// bestilling"). Calls three endpoints (base vehicle data, environment,
// equipment) and returns all three combined; each is independent (a used/
// older vehicle may lack environment/equipment data, or MotorAPI may 404
// just one of the three), so one endpoint failing doesn't fail the whole
// request — its own error is embedded in that section of the response
// instead. Admin-gated (requireAdmin, not requireSysadm) — regular
// admins reach this via NewVehiclePage.tsx (requireAdmin, not sysadm
// only, see App.tsx's /new-vehicle route), not just sysadms.
import { requireAdmin } from "./_shared/serverAuth.js";
import { fetchWithTimeout } from "./_shared/fetchWithTimeout.js";
import { stripNumberSpacing } from "../../src/lib/textNormalization.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";

const MOTORAPI_BASE_URL = "https://v1.motorapi.dk";

/** One MotorAPI section's result — either the raw parsed JSON body, or an error message if that specific call failed (non-2xx, or a network/parse failure). */
type MotorApiSection = { data: unknown } | { error: string };

/** Calls one MotorAPI endpoint with the shared X-AUTH-TOKEN header, returning a MotorApiSection rather than throwing — so a single failing section (e.g. a 404 on /equipment for a vehicle MotorAPI has no equipment data for) doesn't take down the other two. */
async function fetchMotorApiSection(path: string, token: string): Promise<MotorApiSection> {
  try {
    const response = await fetchWithTimeout(`${MOTORAPI_BASE_URL}${path}`, {
      label: "MotorAPI",
      headers: { "X-AUTH-TOKEN": token },
    });
    const bodyText = await response.text();
    if (!response.ok) {
      return { error: `MotorAPI svarede ${response.status}: ${bodyText || "(intet svar)"}` };
    }
    try {
      return { data: JSON.parse(bodyText) as unknown };
    } catch {
      return { error: "MotorAPI svarede med ugyldig JSON." };
    }
  } catch {
    return { error: "Kunne ikke kontakte MotorAPI." };
  }
}

/**
 * GET ?regNo=<registration number or VIN>, as a logged-in admin or sysadm.
 * Returns { vehicle, environment, equipment }, each independently either
 * { data } or { error } — see fetchMotorApiSection.
 */
const functionHandler = async (req: Request) => {
  if (req.method !== "GET") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authResult = await requireAdmin(req);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }

  const token = process.env.MOTORAPI_TOKEN;
  if (!token) {
    return json({ error: "Serveren mangler MOTORAPI_TOKEN." }, 500);
  }

  // Stripped of ALL whitespace (not just trimmed) before being sent on to
  // MotorAPI — the plate may have been typed/pasted with spaces (a normal,
  // readable way to enter one), but MotorAPI itself expects the plain
  // registration number.
  const regNo = stripNumberSpacing(new URL(req.url).searchParams.get("regNo") ?? "");
  if (!regNo) {
    return json({ error: "regNo er påkrævet." }, 400);
  }

  const encodedRegNo = encodeURIComponent(regNo);
  const [vehicle, environment, equipment] = await Promise.all([
    fetchMotorApiSection(`/vehicles/${encodedRegNo}`, token),
    fetchMotorApiSection(`/vehicles/${encodedRegNo}/environment`, token),
    fetchMotorApiSection(`/vehicles/${encodedRegNo}/equipment`, token),
  ]);

  return json({ vehicle, environment, equipment }, 200);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("motorapi-vehicle-lookup", functionHandler);
