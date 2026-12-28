// Netlify Function: emails the user a booking is FOR once ConfirmPage.tsx's
// "Bekræft reservation" successfully writes it — a brand-new booking only
// (never "Bekræft ændring"/editing an existing one, see ConfirmPage.tsx's
// own call site). Reached by ANY authenticated role, not just admins — a
// plain "user" booking their own vehicle goes through this exact same
// confirm flow (see ReservationPage.tsx's own doc comment: only an admin
// gets to pick a DIFFERENT "Bruger").
//
// Deliberately takes only { bookingId } and re-derives every displayed
// field (vehicle/department/costumer/recipient) server-side via the
// service-role client, rather than trusting the client's own already-shown
// summary values — same "don't trust the body for anything but which row to
// act on" reasoning as send-vehicle-request.mts's departmentId resolution.
//
// Best-effort: ConfirmPage.tsx's own booking write has already succeeded by
// the time this is called, so a failure here (missing SMTP config, no
// recipient email, etc.) is logged server-side and returned as a normal
// error response, but never something the caller need roll the booking back
// over — see ConfirmPage.tsx's own fire-and-forget call site.
import { getAdminClient } from "./_shared/adminClient.js";
import { asUuid } from "../../src/lib/requestValidation.js";
import { isAnyAdminRole, isSysadmRole, requireUser } from "./_shared/serverAuth.js";
import { escapeHtml, sendMail } from "./_shared/mailer.js";
import { json } from "./_shared/http.js";
import { formatDanishDateTime } from "../../src/lib/time.js";
import { withErrorReporting } from "./_shared/errorReport.js";
import { findOwnDepartmentIds } from "./_shared/departmentLookup.js";

type SendBookingConfirmationBody = {
  bookingId?: string;
};

type BookingQueryRow = {
  booking_id: string;
  vehicle_id: string;
  start: string;
  end: string | null;
  usage: string;
  user_id: string | null;
  department_id: string | null;
  user_profiles: { email: string | null; full_name: string | null; costumer_id: string | null } | null;
  departments: { name: string; costumers: { name: string | null } | null } | null;
};

/** Builds the HTML email body: the header line (see this function's own doc comment for the two variants), then the same Kunde/afdeling, Køretøj, Anvendelse, Start, Slut rows ConfirmPage.tsx's own read-only summary shows. */
function buildHtmlBody(fields: {
  headerLine: string;
  departmentLabel: string;
  vehicleLabel: string;
  anvendelse: string;
  start: string;
  end: string;
}): string {
  const row = (label: string, value: string) => `
    <tr>
      <td style="border:1px solid #d6dce2;padding:6px 12px;font-weight:600;background:#f3f5f7;">${escapeHtml(label)}</td>
      <td style="border:1px solid #d6dce2;padding:6px 12px;">${escapeHtml(value)}</td>
    </tr>`;

  return `
    <p>${escapeHtml(fields.headerLine)}</p>

    <table style="border-collapse:collapse;font-family:sans-serif;font-size:14px;">
      ${row("Kunde/afdeling", fields.departmentLabel)}
      ${row("Køretøj", fields.vehicleLabel)}
      ${row("Anvendelse", fields.anvendelse)}
      ${row("Start", fields.start)}
      ${row("Slut", fields.end)}
    </table>
    `;
}

/**
 * POST { bookingId } as any authenticated user (see requireUser — a plain
 * "user" confirming their own booking reaches this too). Fetches the just-
 * written booking row (+ its user_profiles/departments/costumers relations)
 * and the caller's own profile, then emails the booking's OWN user
 * (booking.user_id — not necessarily the caller). The header line depends on
 * whether the caller IS that user: "Du har oprettet følgende reservation:"
 * when booking for themselves, or "{caller navn} har oprettet en
 * reservation til dig:" when an admin booked it for someone else.
 */
const functionHandler = async (req: Request) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authResult = await requireUser(req);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }

  let body: SendBookingConfirmationBody;
  try {
    body = (await req.json()) as SendBookingConfirmationBody;
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }

  const bookingId = asUuid(body.bookingId);
  if (!bookingId) {
    return json({ error: "bookingId er påkrævet." }, 400);
  }

  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) {
    return json({ error: adminClientResult.error }, adminClientResult.status);
  }
  const { admin } = adminClientResult;

  const [{ data: booking, error: bookingError }, { data: callerProfile }] = await Promise.all([
    admin
      .from("bookings")
      .select(
        "booking_id, vehicle_id, start, end, usage, user_id, department_id, user_profiles(email, full_name, costumer_id), departments(name, costumers(name))",
      )
      .eq("booking_id", bookingId)
      .maybeSingle<BookingQueryRow>(),
    admin
      .from("user_profiles")
      .select("full_name, email, role, costumer_id, department_id")
      .eq("user_id", authResult.userId)
      .maybeSingle<{ full_name: string | null; email: string | null; role: string; costumer_id: string | null; department_id: string | null }>(),
  ]);

  if (bookingError || !booking) {
    console.error("[send-booking-confirmation] booking lookup failed:", bookingError);
    return json({ error: "Reservationen blev ikke fundet." }, 404);
  }

  const { data: vehicle } = await admin
    .from("vehicle_profiles")
    .select("number_plate, vehicle_ident, brand, model, costumer_id")
    .eq("vehicle_id", booking.vehicle_id)
    .maybeSingle<{
      number_plate: string | null;
      vehicle_ident: string | null;
      brand: string | null;
      model: string | null;
      costumer_id: string | null;
    }>();

  // Only someone who could actually have created this booking may trigger
  // its email: the booked user themselves, an admin of the vehicle's own
  // costumer (booking on someone's behalf), or a sysadm. Otherwise any
  // logged-in user could make FLEETii email any booking's owner by id.
  const mayNotify =
    authResult.userId === booking.user_id ||
    isSysadmRole(callerProfile?.role) ||
    (isAnyAdminRole(callerProfile?.role) &&
      Boolean(callerProfile?.costumer_id) &&
      callerProfile?.costumer_id === vehicle?.costumer_id);
  if (!mayNotify) {
    return json({ error: "Du har ikke adgang til denne reservation." }, 403);
  }
  const isSelfBooking = authResult.userId === booking.user_id;
  if (!isSelfBooking) {
    // Code review 2026-12-27, L5: the booked user must belong to the
    // vehicle's own costumer — otherwise a booking made for a user of
    // another costumer would email a stranger about this costumer's car.
    if (!vehicle?.costumer_id || booking.user_profiles?.costumer_id !== vehicle.costumer_id) {
      return json({ error: "Brugeren hører ikke til køretøjets kunde." }, 403);
    }
    // And a regular admin only for bookings in their own departments
    // (Hjemmeafdeling + grants), the same rule as everywhere else (M1).
    if (!isSysadmRole(callerProfile?.role)) {
      const own = await findOwnDepartmentIds(admin, { userId: authResult.userId, departmentId: callerProfile?.department_id ?? null });
      if (!booking.department_id || !own.has(booking.department_id)) {
        return json({ error: "Du har ikke adgang til denne reservation." }, 403);
      }
    }
  }

  const recipientEmail = booking.user_profiles?.email;
  if (!recipientEmail) {
    return json({ error: "Ingen e-mailadresse fundet for brugeren." }, 400);
  }

  // Same vehicle_ident-over-number_plate fallback as every other vehicle
  // label app-wide (see liveVehicleDataSource.ts's toVehicle2Hire).
  const plateLabel = vehicle?.vehicle_ident?.trim() || vehicle?.number_plate || booking.vehicle_id;
  const vehicleLabel = vehicle ? `${plateLabel}: ${vehicle.brand ?? ""} ${vehicle.model ?? ""}`.trim() : plateLabel;

  const departmentLabel = booking.departments
    ? booking.departments.costumers?.name
      ? `${booking.departments.costumers.name} / ${booking.departments.name}`
      : booking.departments.name
    : "—";

  const isSelf = isSelfBooking;
  const callerName = callerProfile?.full_name?.trim() || callerProfile?.email || "En bruger";
  const headerLine = isSelf ? "Du har oprettet følgende reservation:" : `${callerName} har oprettet en reservation til dig:`;

  const result = await sendMail({
    to: recipientEmail,
    subject: "Ny reservation i FLEETii",
    html: buildHtmlBody({
      headerLine,
      departmentLabel,
      vehicleLabel,
      anvendelse: booking.usage,
      start: formatDanishDateTime(booking.start),
      end: booking.end ? formatDanishDateTime(booking.end) : "Ingen slutdato",
    }),
  });

  if (!result.ok) {
    return json({ error: `Kunne ikke sende mail: ${result.error}` }, 502);
  }

  return json({ ok: true }, 200);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("send-booking-confirmation", functionHandler);
