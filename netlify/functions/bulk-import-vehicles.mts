// Netlify Function: bulk-creates pending vehicle requests from a
// customer-supplied CSV or JSON file — the file-based sibling of
// send-vehicle-request.mts, inserting the exact same kind of
// costumer_orders row (order_type: "Opret") per row instead of one at a
// time from NewVehiclePage.tsx's form.
//
// Deliberately does NOT call 2hire at all. A *real*, live vehicle_profiles
// row only comes into existence via 2hire's register API, which needs a QR
// code physically scanned off the installed hardware plus a 2hire
// board-profile id — inherently a one-vehicle-at-a-time, human-in-the-loop
// step (see 2hire-register-vehicle.mts) that no customer's exported
// inventory data would ever contain. This function creates the pending
// order only; an admin still finishes each vehicle's real 2hire pairing
// afterward, one at a time, via the existing VehicleCreatePage.tsx flow —
// unchanged.
//
// Unlike send-vehicle-request.mts, this does NOT email FLEETii staff per
// row — N rows would mean N emails. Contactperson/-email/-number are also
// not per-row fields (no customer inventory export has a "who do I contact
// about this specific vehicle" column) — supplied once for the whole batch,
// defaulting to the caller's own profile, same as NewVehiclePage.tsx's own
// pre-fill.
//
// Rows are processed sequentially, not in parallel — see
// bulk-import-users.mts's identical reasoning re: findOrCreateDepartment's
// race-free-within-one-batch requirement. A failed row is recorded and
// skipped, not fatal to the batch.
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "./_shared/adminClient.js";
import { asNormalizedNumberString, asTrimmedString } from "../../src/lib/requestValidation.js";
import { parseImportFile, type ImportRow } from "../../src/lib/bulkImportParsing.js";
import { DRIVMIDDEL_OPTIONS } from "../../src/lib/bookings.js";
import { isSysadmRole, requireAdmin } from "./_shared/serverAuth.js";
import { buildImportDepartmentScope, resolveDepartmentNames, scopeImportDepartment, type DepartmentResolution, type ImportDepartmentScope } from "./_shared/departmentLookup.js";
import { mapWithConcurrency } from "./_shared/concurrency.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";

type BulkImportVehiclesBody = {
  format?: "csv" | "json";
  fileContent?: string;
  /** Only consulted for a caller with role "sysadm" — a regular admin always imports into their own costumer, same as bulk-import-users.mts. */
  costumerId?: string;
  /** Whole-batch contact fields — see file header. Default to the caller's own user_profiles row if omitted. */
  contactperson?: string;
  contactemail?: string;
  contactnumber?: string;
  /** The department the import page was working in: rows with a blank Afdeling go there. Checked against the caller's departments (sysadm: the costumer's). */
  defaultDepartmentId?: string;
};

type RowResult = { row: number; success: boolean; orderId?: string; error?: string };

const DRIVMIDDEL_SET = new Set<string>(DRIVMIDDEL_OPTIONS);

/**
 * Rows imported at the same time. One at a time let a few dozen rows run
 * past Netlify's Function time limit (each row waits on Supabase Auth and,
 * for users, an SMTP welcome e-mail); 4 keeps SMTP/Auth comfortable while
 * cutting the wall-clock time about fourfold (code review 2026-09-26).
 */
const IMPORT_CONCURRENCY = 4;

/**
 * POST { format: "csv"|"json", fileContent, costumerId?, contactperson?,
 * contactemail?, contactnumber? } as an authenticated admin. Parses
 * fileContent into rows (Nummerplade required; Køretøj-ID/Afdeling/Brand/
 * Mærke/Årgang/Drivmiddel/P-plads/Kilometerstand/Drivmiddelniveau optional —
 * see public/templates/bulk-import/koretojer-template.csv), resolves the batch's
 * target costumer the same way bulk-import-users.mts does, then inserts one
 * costumer_orders "Opret" row per row, continuing past individual row
 * failures.
 */
const functionHandler = async (req: Request) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authResult = await requireAdmin(req);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }

  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) {
    return json({ error: adminClientResult.error }, adminClientResult.status);
  }
  const { admin } = adminClientResult;

  let body: BulkImportVehiclesBody;
  try {
    body = (await req.json()) as BulkImportVehiclesBody;
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }

  const format = body.format;
  const fileContent = asTrimmedString(body.fileContent);
  if ((format !== "csv" && format !== "json") || !fileContent) {
    return new Response(
      JSON.stringify({ error: 'format ("csv" eller "json") og fileContent er påkrævet.' }),
      { status: 400 },
    );
  }

  let rows: ImportRow[];
  try {
    rows = parseImportFile(fileContent, format);
  } catch (parseError) {
    return new Response(
      JSON.stringify({ error: parseError instanceof Error ? parseError.message : "Kunne ikke læse filen." }),
      { status: 400 },
    );
  }
  if (rows.length === 0) {
    return json({ error: "Filen indeholder ingen rækker." }, 400);
  }


  const { data: caller } = await admin
    .from("user_profiles")
    .select("costumer_id, department_id, role, full_name, email, phone")
    .eq("user_id", authResult.userId)
    .maybeSingle<{ costumer_id: string | null; department_id: string | null; role: string; full_name: string | null; email: string | null; phone: string | null }>();

  const isSysadm = isSysadmRole(caller?.role);
  let costumerId: string;
  if (isSysadm) {
    const requested = asTrimmedString(body.costumerId);
    if (!requested) {
      return json({ error: "costumerId er påkrævet for sysadm." }, 400);
    }
    const { data: costumerRow } = await admin
      .from("costumers")
      .select("costumer_id")
      .eq("costumer_id", requested)
      .maybeSingle<{ costumer_id: string }>();
    if (!costumerRow) {
      return json({ error: "Ukendt costumerId." }, 400);
    }
    costumerId = costumerRow.costumer_id;
  } else {
    if (!caller?.costumer_id) {
      return json({ error: "Din bruger er ikke tilknyttet en kunde." }, 403);
    }
    costumerId = caller.costumer_id;
  }

  // Whole-batch contact fields, defaulting to the caller's own profile —
  // same pre-fill NewVehiclePage.tsx does for a single request.
  const contactperson = asTrimmedString(body.contactperson) || asTrimmedString(caller?.full_name ?? undefined) || null;
  const contactemail = asTrimmedString(body.contactemail) || asTrimmedString(caller?.email ?? undefined) || null;
  const contactnumber = asNormalizedNumberString(body.contactnumber) || asNormalizedNumberString(caller?.phone ?? undefined) || null;
  if (!contactperson || !contactemail || !contactnumber) {
    return new Response(
      JSON.stringify({ error: "Kontaktperson, kontakt e-mail og kontaktnummer mangler (og kunne ikke udledes fra din egen profil)." }),
      { status: 400 },
    );
  }

  // Each distinct department is looked up (or created) once, up front and
  // in order — only for rows that would reach that step (a Nummerplade and a
  // valid Drivmiddel), same as before — so the concurrent rows below never
  // race to create the same new department.
  const departments = await resolveDepartmentNames(
    admin,
    rows
      .filter((row) => asNormalizedNumberString(row.Nummerplade) && DRIVMIDDEL_SET.has(asTrimmedString(row.Drivmiddel) || "Benzin"))
      .map((row) => asTrimmedString(row.Afdeling))
      .filter((name): name is string => Boolean(name)),
    costumerId,
    // Only a sysadm (setting up a costumer) may create departments by import;
    // for an admin an unknown name is a row error, not a new department.
    { allowCreate: isSysadm },
  );

  // A regular admin imports only into their own departments (Hjemmeafdeling
  // + grants); a sysadm is unrestricted within the costumer. A blank
  // Afdeling means the department the import page was opened in, else the
  // admin's Hjemmeafdeling (see scopeImportDepartment).
  const scopeResult = await buildImportDepartmentScope(admin, {
    isSysadm,
    userId: authResult.userId,
    callerDepartmentId: caller?.department_id ?? null,
    costumerId,
    requestedDefault: asTrimmedString(body.defaultDepartmentId) || null,
  });
  if ("error" in scopeResult) return json({ error: scopeResult.error }, 403);
  const departmentScope: ImportDepartmentScope = scopeResult;

  const results: RowResult[] = await mapWithConcurrency(rows, IMPORT_CONCURRENCY, async (row, i) => ({
    row: i + 1,
    ...(await importVehicleRow(admin, row, { costumerId, contactperson, contactemail, contactnumber, departments, departmentScope })),
  }));

  const successCount = results.filter((r) => r.success).length;
  return new Response(
    JSON.stringify({ results, successCount, failureCount: results.length - successCount }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
};

async function importVehicleRow(
  admin: SupabaseClient,
  row: ImportRow,
  ctx: {
    costumerId: string;
    contactperson: string;
    contactemail: string;
    contactnumber: string;
    departments: Map<string, DepartmentResolution>;
    departmentScope: ImportDepartmentScope;
  },
): Promise<Omit<RowResult, "row">> {
  const numberPlate = asNormalizedNumberString(row.Nummerplade);
  if (!numberPlate) {
    return { success: false, error: "Nummerplade mangler." };
  }

  const rawDrivmiddel = asTrimmedString(row.Drivmiddel);
  const drivmiddel = rawDrivmiddel || "Benzin";
  if (!DRIVMIDDEL_SET.has(drivmiddel)) {
    return { success: false, error: `Drivmiddel skal være en af: ${DRIVMIDDEL_OPTIONS.join(", ")}.` };
  }

  // Already found/created up front (resolveDepartmentNames) — never created
  // here, since rows run concurrently.
  const departmentName = asTrimmedString(row.Afdeling);
  let departmentId: string | null = null;
  if (departmentName) {
    const resolved = ctx.departments.get(departmentName);
    if (!resolved || "error" in resolved) {
      return { success: false, error: `Afdeling "${departmentName}": ${resolved?.error ?? "kunne ikke slås op."}` };
    }
    departmentId = resolved.departmentId;
  }
  const scoped = scopeImportDepartment(departmentId, departmentName || null, ctx.departmentScope);
  if ("error" in scoped) return { success: false, error: scoped.error };
  departmentId = scoped.departmentId;

  const { data: insertedOrder, error: insertError } = await admin
    .from("costumer_orders")
    .insert({
      order_type: "Opret",
      costumer_id: ctx.costumerId,
      department_id: departmentId,
      vehicle_ident: asTrimmedString(row["Køretøj-ID"]) || null,
      parking: asTrimmedString(row["P-plads"]) || null,
      number_plate: numberPlate,
      brand: asTrimmedString(row.Brand) || null,
      model: asTrimmedString(row["Mærke"]) || null,
      model_year: asTrimmedString(row["Årgang"]) || null,
      fuel_level: asTrimmedString(row["Drivmiddelniveau"]) || null,
      mileage: asTrimmedString(row["Kilometerstand"]) || null,
      drivmiddel,
      needs_fleetii_device: true,
      fleetii_device_id: null,
      contactperson: ctx.contactperson,
      contactemail: ctx.contactemail,
      contactnumber: ctx.contactnumber,
    })
    .select("order_id")
    .single<{ order_id: string }>();

  if (insertError || !insertedOrder) {
    return { success: false, error: insertError?.message ?? "Kunne ikke oprette bestillingen." };
  }

  return { success: true, orderId: insertedOrder.order_id };
}

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("bulk-import-vehicles", functionHandler);
