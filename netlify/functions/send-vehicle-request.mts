// Netlify Function: records a "please create/provision this vehicle"
// request as a costumer_orders row, then emails FLEETii staff about it (no
// vehicle-provisioning API to call directly — a human sets the device up).
// Reached from NewVehiclePage.tsx. The row is inserted BEFORE the email is
// sent — deliberately, so the request survives as real data even if the
// email later fails or gets lost, rather than existing only as a mail FLEETii
// staff has to remember to act on.
//
// Uses the service-role key for the insert — costumer_orders' own INSERT RLS
// policy (see supabase/applied/costumer_orders_table.sql) would already
// allow this for a regular admin acting within their own costumer, but
// costumer_id/department_id are resolved from the CALLER'S OWN profile here
// (not trusted from the request body) so a hand-crafted request can't
// attribute an order to a different costumer — same reasoning as
// create-user.mts's own costumer scoping.
//
// Mail transport (SMTP) lives in _shared/mailer.ts, shared with
// create-user.mts's welcome email. MAIL_RECEIVER is this function's own
// recipient (FLEETii staff) — unrelated to who create-user.mts emails.
import { getAdminClient } from "./_shared/adminClient.js";
import { findOwnDepartmentIds } from "./_shared/departmentLookup.js";
import { asNormalizedNumberString, asTrimmedString } from "../../src/lib/requestValidation.js";
import { isSysadmRole, requireAdmin } from "./_shared/serverAuth.js";
import { escapeHtml, sendMail } from "./_shared/mailer.js";
import { DRIVMIDDEL_OPTIONS } from "../../src/lib/bookings.js";
import { json } from "./_shared/http.js";
import { siteBaseUrl } from "./_shared/siteUrl.js";
import { withErrorReporting } from "./_shared/errorReport.js";

type SendVehicleRequestBody = {
  afdeling?: string | null;
  /** The department the vehicle is ordered for. sysadm: required (NewVehiclePage.tsx's Kunde/Afdeling picker) and resolved to its own costumer_id. Admin: the page's department (title-row dropdown), accepted only if it is one of the caller's own departments (home + grants); left out, the home department is used. Either way, this — not afdeling's display name — decides the inserted row's department_id (and the e-mail's department name). */
  departmentId?: string | null;
  /** Company-wide "Køretøj-ID" identifier — optional, see costumer_orders_add_vehicle_ident.sql. */
  vehicleIdent?: string | null;
  /** Parking spot — optional free text, see costumer_orders_add_parking.sql. */
  parking?: string | null;
  /** Free-text note to FLEETii re. the vehicle/installation — optional, see costumer_orders_add_comment.sql. */
  comment?: string | null;
  nummerplade?: string;
  /** Optional as of costumer_orders_brand_model_year_nullable.sql — no longer required on NewVehiclePage.tsx, fillable later on VehicleCreatePage.tsx (incl. its MotorAPI fill button). */
  brand?: string | null;
  maerke?: string | null;
  aargang?: string | null;
  /** Optional — not always known (e.g. a genuinely new vehicle), free-text same as the other fields. */
  fuelLevel?: string | null;
  mileage?: string | null;
  /** One of vehicle_profiles.drivmiddel's allowed values (see NewVehiclePage.tsx's <select>) — falls back to the column's own "Benzin" default (see costumer_orders_add_drivmiddel.sql) if somehow missing, same as an omitted insert column would. */
  drivmiddel?: string | null;
  /** Whether a NEW FLEETii device needs to be installed — false means the vehicle already has one, identified by fleetiiDeviceId instead (see NewVehiclePage.tsx's own doc comment). Defaults true if omitted, matching the client's own default. */
  needsFleetiiDevice?: boolean;
  fleetiiDeviceId?: string | null;
  kontaktperson?: string;
  kontaktemail?: string;
  kontaktnummer?: string;
};

/** Builds the HTML table of vehicle-request fields that becomes the email body. */
function buildHtmlBody(fields: {
  /** This deploy's own origin (process.env.URL, set automatically by Netlify — same fallback convention as create-user.mts's loginUrl), so the emailed link follows the site wherever it's hosted instead of a domain baked in at write-time. */
  baseUrl: string;
  orderId: string;
  customerName: string;
  afdeling: string;
  vehicleIdent: string;
  parking: string;
  comment: string;
  nummerplade: string;
  brand: string;
  maerke: string;
  aargang: string;
  mileage: string;
  drivmiddel: string;
  fleetiiDevice: string;
  kontaktperson: string;
  kontaktemail: string;
  kontaktnummer: string;
}): string {
  const row = (label: string, value: string) => `
    <tr>
      <td style="border:1px solid #d6dce2;padding:6px 12px;font-weight:600;background:#f3f5f7;">${escapeHtml(label)}</td>
      <td style="border:1px solid #d6dce2;padding:6px 12px;">${escapeHtml(value)}</td>
    </tr>`;

  return `
    <h1>Ny bestilling af køretøj i FLEETii</h1>

    <p>En administrator hos ${escapeHtml(fields.customerName)} har anmodet om, at der
    oprettes et nyt køretøj i FLEETii. Se nedenstående detaljer.</p>
  
    <table style="border-collapse:collapse;font-family:sans-serif;font-size:14px;">
      ${row("Kunde", fields.customerName)}
      ${row("Afdeling", fields.afdeling)}
      ${row("P-plads", fields.parking || "—")}
      ${row("Køretøj-ID", fields.vehicleIdent || "—")}
      ${row("Nummerplade", fields.nummerplade)}
      ${row("Brand", fields.brand || "—")}
      ${row("Mærke", fields.maerke || "—")}
      ${row("Årgang", fields.aargang || "—")}
      ${row("Kilometerstand", fields.mileage || "—")}
      ${row("Drivmiddel", fields.drivmiddel)}
      ${row("FLEETii device", fields.fleetiiDevice)}
      ${row("Kontaktperson", fields.kontaktperson)}
      ${row("Kontakt e-mail", fields.kontaktemail)}
      ${row("Kontakt tlf.", fields.kontaktnummer)}
      ${row("Kommentarer", fields.comment || "—")}
    </table>

    <p>Du kan oprette køretøjet og registrere det i 2hire og FLEETii gennem flg. link:
    <a href="${fields.baseUrl}/vehicle-create/${fields.orderId}">${fields.baseUrl}/vehicle-create</a></p>

    <p>For at oprette køretøjet i FLEETii skal du logge ind på FLEETii med en
    sysadm-bruger.</p>
    `;
}

/**
 * POST { afdeling?, departmentId?, vehicleIdent?, parking?, comment?, nummerplade, brand?, maerke?, aargang?, fuelLevel?, mileage?,
 * drivmiddel?, needsFleetiiDevice?, fleetiiDeviceId?, kontaktperson, kontaktemail,
 * kontaktnummer } as an authenticated admin (see requireAdmin). Validates every REQUIRED text field
 * is non-empty (plus fleetiiDeviceId when needsFleetiiDevice is false, plus
 * departmentId when the caller is a sysadm — see the departmentId
 * resolution below) — brand/maerke/aargang/fuelLevel/mileage are all
 * optional, not always known at request time (brand/model/model_year can be
 * filled in later on VehicleCreatePage.tsx, see
 * costumer_orders_brand_model_year_nullable.sql). Inserts a matching
 * costumer_orders row (costumer_id from the caller's own profile, or from
 * the resolved departmentId for a sysadm; department_id from departmentId —
 * see below), then emails the request to MAIL_RECEIVER — via SMTP or Resend, see
 * sendMail.
 */
const functionHandler = async (req: Request) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authResult = await requireAdmin(req);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }

  const mailReceiver = process.env.MAIL_RECEIVER;
  if (!mailReceiver) {
    return json({ error: "Serveren mangler MAIL_RECEIVER." }, 500);
  }

  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) {
    return json({ error: adminClientResult.error }, adminClientResult.status);
  }
  const { admin } = adminClientResult;

  let body: SendVehicleRequestBody;
  try {
    body = (await req.json()) as SendVehicleRequestBody;
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }

  const vehicleIdent = asTrimmedString(body.vehicleIdent);
  const parking = asTrimmedString(body.parking);
  const comment = asTrimmedString(body.comment);
  const nummerplade = asNormalizedNumberString(body.nummerplade);
  const brand = asTrimmedString(body.brand);
  const maerke = asTrimmedString(body.maerke);
  const aargang = asTrimmedString(body.aargang);
  const fuelLevel = asTrimmedString(body.fuelLevel);
  const mileage = asTrimmedString(body.mileage);
  const drivmiddel = asTrimmedString(body.drivmiddel) || "Benzin";
  // Checked here against the same list as the DB's CHECK constraint — an
  // invalid value used to reach the insert and come back as a generic
  // "Kunne ikke oprette bestillingen" (code review 2026-09-26).
  if (!(DRIVMIDDEL_OPTIONS as readonly string[]).includes(drivmiddel)) {
    return json({ error: `Drivmiddel skal være en af: ${DRIVMIDDEL_OPTIONS.join(", ")}.` }, 400);
  }
  const kontaktperson = asTrimmedString(body.kontaktperson);
  const kontaktemail = asTrimmedString(body.kontaktemail);
  const kontaktnummer = asNormalizedNumberString(body.kontaktnummer);
  if (!nummerplade || !kontaktperson || !kontaktemail || !kontaktnummer) {
    return new Response(
      JSON.stringify({
        error: "Nummerplade, kontaktperson, kontakt e-mail og kontaktnummer er påkrævet.",
      }),
      { status: 400 },
    );
  }

  const needsFleetiiDevice = body.needsFleetiiDevice ?? true;
  const fleetiiDeviceId = asTrimmedString(body.fleetiiDeviceId);
  if (!needsFleetiiDevice && !fleetiiDeviceId) {
    return new Response(
      JSON.stringify({ error: "FLEETii device id er påkrævet, når der ikke skal installeres et nyt device." }),
      { status: 400 },
    );
  }
  const fleetiiDevice = needsFleetiiDevice ? "Nyt device skal installeres" : `Eksisterende device (id: ${fleetiiDeviceId})`;

  // Only a last-resort fallback: both branches below replace it with the
  // department's real name from the database whenever there is one.
  let afdeling = asTrimmedString(body.afdeling) || "—";


  const { data: caller } = await admin
    .from("user_profiles")
    .select("role, costumer_id, department_id")
    .eq("user_id", authResult.userId)
    .maybeSingle<{ role: string; costumer_id: string | null; department_id: string | null }>();

  // A sysadm isn't scoped to one costumer (platform-wide role — same
  // exception as create-user.mts's own isSysadm branch), so their own
  // profile's costumer_id/department_id can't be relied on here — the
  // Kunde/Afdeling picker they used (NewVehiclePage.tsx) supplies
  // departmentId instead, resolved to its OWN costumer_id below rather than
  // trusted as-is, same "don't trust the body directly" reasoning as the
  // module comment up top.
  let costumerId: string | null;
  let departmentId: string | null;
  if (isSysadmRole(caller?.role)) {
    const requestedDepartmentId = asTrimmedString(body.departmentId);
    if (!requestedDepartmentId) {
      return json({ error: "Kunde og afdeling er påkrævet." }, 400);
    }
    const { data: requestedDepartment } = await admin
      .from("departments")
      .select("department_id, name, costumer_id")
      .eq("department_id", requestedDepartmentId)
      .maybeSingle<{ department_id: string; name: string; costumer_id: string | null }>();
    if (!requestedDepartment?.costumer_id) {
      return json({ error: "Ugyldig afdeling." }, 400);
    }
    costumerId = requestedDepartment.costumer_id;
    departmentId = requestedDepartment.department_id;
    // Authoritative, not the client's own afdeling text — see the type's
    // own doc comment on departmentId.
    afdeling = requestedDepartment.name;
  } else {
    costumerId = caller?.costumer_id ?? null;
    // The department the page was working in (NewVehiclePage's title-row
    // choice, sent as departmentId), if it is one of the admin's own
    // (home + grants — the same rule as RLS's can_access_department());
    // otherwise, or when none was sent (an older client), their home
    // department.
    const requestedDepartmentId = asTrimmedString(body.departmentId);
    const ownDepartmentIds = caller ? await findOwnDepartmentIds(admin, { userId: authResult.userId, departmentId: caller.department_id }) : null;
    if (requestedDepartmentId && !ownDepartmentIds?.has(requestedDepartmentId)) {
      return json({ error: "Du kan kun bestille køretøjer til dine egne afdelinger." }, 403);
    }
    departmentId = requestedDepartmentId ?? caller?.department_id ?? null;
    // The e-mail shows this department's real name, not the afdeling text
    // the browser sent (which could disagree with departmentId — code review
    // 2026-09-26).
    if (departmentId) {
      const { data: department } = await admin
        .from("departments")
        .select("name")
        .eq("department_id", departmentId)
        .maybeSingle<{ name: string }>();
      if (department?.name) afdeling = department.name;
    }
  }

  if (!costumerId) {
    return new Response(
      JSON.stringify({ error: "Din bruger er ikke tilknyttet en kunde — kan ikke oprette bestillingen." }),
      { status: 403 },
    );
  }

  // A vehicle already in FLEETii under this Nummerplade (any costumer,
  // ignoring spaces and case) must not be ordered again — a typo'd plate
  // re-submitted as "new" would otherwise create a duplicate order. Checked
  // here with the service role (supabase/vehicle_plate_exists.sql); it used
  // to be done in the browser over every plate RLS showed (code review
  // 2026-12-27, L1). A 409 with code "duplicate_plate" makes
  // NewVehiclePage.tsx show its "allerede registreret" popup.
  const { data: plateExists, error: plateError } = await admin.rpc("vehicle_plate_exists", { plate: nummerplade });
  if (plateError) {
    return json({ error: `Kunne ikke kontrollere nummerpladen: ${plateError.message}` }, 500);
  }
  if (plateExists === true) {
    return json({ error: "Dette køretøj er allerede registreret i FLEETii.", code: "duplicate_plate" }, 409);
  }

  // The costumer name is only needed for the email built further below
  // (alongside insertedOrder.order_id), never by the insert itself — so this
  // read and the costumer_orders write run concurrently rather than one
  // after the other.
  const [{ data: customer }, { data: insertedOrder, error: insertError }] = await Promise.all([
    admin.from("costumers").select("name").eq("costumer_id", costumerId).maybeSingle<{ name: string | null }>(),
    admin
      .from("costumer_orders")
      .insert({
        order_type: "Opret",
        costumer_id: costumerId,
        department_id: departmentId,
        vehicle_ident: vehicleIdent || null,
        parking: parking || null,
        comment: comment || null,
        number_plate: nummerplade,
        brand: brand || null,
        model: maerke || null,
        model_year: aargang || null,
        fuel_level: fuelLevel || null,
        mileage: mileage || null,
        drivmiddel,
        needs_fleetii_device: needsFleetiiDevice,
        fleetii_device_id: needsFleetiiDevice ? null : fleetiiDeviceId,
        contactperson: kontaktperson,
        contactemail: kontaktemail,
        contactnumber: kontaktnummer,
      })
      .select("order_id")
      .single<{ order_id: string }>(),
  ]);
  const customerName = customer?.name ?? "—";

  if (insertError || !insertedOrder) {
    // Raw Postgres error logged server-side only — NewVehiclePage.tsx
    // already surfaces whatever `error` comes back here via its own
    // sendError state (the same path every other failure in this function
    // uses), so a clean Danish message is what the admin actually sees.
    console.error("[send-vehicle-request] costumer_orders insert failed:", insertError);
    return new Response(
      JSON.stringify({ error: "Kunne ikke oprette bestillingen. Prøv igen senere eller kontakt FLEETII direkte." }),
      { status: 500 },
    );
  }

  const result = await sendMail({
    to: mailReceiver,
    subject: `${customerName} - Oprettelse af nyt køretøj (${nummerplade}) i FLEETii`,
    html: buildHtmlBody({
      baseUrl: siteBaseUrl(),
      orderId: insertedOrder.order_id,
      customerName,
      afdeling,
      vehicleIdent: vehicleIdent ?? "",
      parking: parking ?? "",
      comment: comment ?? "",
      nummerplade,
      brand: brand ?? "",
      maerke: maerke ?? "",
      aargang: aargang ?? "",
      mileage: mileage ?? "",
      drivmiddel,
      fleetiiDevice,
      kontaktperson,
      kontaktemail,
      kontaktnummer,
    }),
  });

  if (!result.ok) {
    return json({ error: `Kunne ikke sende mail: ${result.error}` }, 502);
  }

  return json({ ok: true }, 200);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("send-vehicle-request", functionHandler);
