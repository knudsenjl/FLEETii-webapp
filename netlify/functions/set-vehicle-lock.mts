// Netlify Function: sends the real 2hire lock/unlock command
// (sendGenericCommand "stop"/"start") and, only once that succeeds, persists
// the result as vehicle_signals.locked — so that flag now reflects the last
// CONFIRMED real command, not a purely virtual toggle (see
// supabase/vehicle_signals_add_locked.sql's original "deferred" framing,
// since superseded by this). Also appends a 'lock'/'unlock' row to
// vehicle_signal_history (see vehicle_signal_history_table.sql) recording
// which user_id fulfilled the command and when — this is a real 2hire
// command FLEETii itself sent, not a signal 2hire pushed to us, so it can't
// go through 2hire-webhook.mts; this is the only other writer of that table.
// Reached from useVehicleLockState.ts, used by the Lås/Lås op buttons on
// BookingDetailsPage.tsx and VehicleDetailsPage.tsx.
//
// requireUser-gated, not admin-only — a regular user needs to toggle the
// lock on their own reservation, and a receptionist on a drop-in guest's
// behalf (same window rules). The vehicle_signals write goes through the
// upsert_vehicle_signal_if_newer() RPC (SECURITY DEFINER, service-role
// caller) — same "service-role writes only" pattern as
// netlify/functions/2hire-webhook.mts, which every other signal on this
// table also goes through.
//
// Re-validates authorization server-side rather than trusting the calling
// UI's disabled-button state: a sysadm may act on any vehicle; a
// regular "admin" only on vehicles of their own departments (Hjemmeafdeling
// + grants, the same rule as RLS's can_access_department); a regular
// user only if one of their OWN bookings on this vehicle currently has the
// requested action enabled, per the exact same three rules the button uses
// (see src/lib/bookings.ts's computeLockButtonState/findAdjacentBookings —
// reused here via _shared/vehicleLock.ts, not reimplemented, so the two
// can't drift apart). The 2hire command + history/signal writes also live
// there (sendAndRecordLock), shared with the drop-in guest path. A regular
// user also can't supply a `command` override — that's the admin-only Bloker/
// Frigiv path (VehicleDetailsPage.tsx), which physically locks/unlocks
// independent of the persisted `locked` flag; forcing the default mapping
// for non-admins closes the gap where an authorized `locked: true` request
// could otherwise sneak through `command: "start"` (a real unlock).
//
// Per the "per-costumer 2hire credentials" plan: the credential used to
// authenticate the real 2hire command is resolved from the TARGET vehicle's
// costumer_id (not the caller's own — a sysadm has none), same as every
// other function this plan touches.
import { asUuid } from "../../src/lib/requestValidation.js";
import { getAdminClient } from "./_shared/adminClient.js";
import { isAnyAdminRole, isReceptionistRole, isSysadmRole, requireUser } from "./_shared/serverAuth.js";
import { OUTSIDE_OWN_DEPARTMENTS_ERROR, findOwnDepartmentIds, isVehicleInDepartments } from "./_shared/departmentLookup.js";
import { anyOwnBookingAllows, loadLockContext, sendAndRecordLock, type VehicleBooking } from "./_shared/vehicleLock.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";

// `command`, if present, overrides which real 2hire generic command is sent
// (default: `locked ? "stop" : "start"`) while `locked` still controls what
// gets persisted to vehicle_signals — lets a caller send one physical
// command while recording a different resting state. Used by
// VehicleDetailsPage.tsx's "Frigiv køretøj" (sends "start" to release the
// 2hire-side immobilization, but persists locked: true, the normal
// available-vehicle resting state — see useVehicleLockState.ts's setLock).
type SetVehicleLockBody = { vehicleId?: string; locked?: boolean; command?: "start" | "stop" };

const functionHandler = async (req: Request) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authResult = await requireUser(req);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }

  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) {
    return json({ error: adminClientResult.error }, adminClientResult.status);
  }
  const { admin } = adminClientResult;

  let body: SetVehicleLockBody;
  try {
    body = (await req.json()) as SetVehicleLockBody;
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }

  const vehicleId = asUuid(body.vehicleId);
  if (!vehicleId) {
    return json({ error: "vehicleId er påkrævet." }, 400);
  }
  if (typeof body.locked !== "boolean") {
    return json({ error: "locked skal være true eller false." }, 400);
  }
  if (body.command !== undefined && body.command !== "start" && body.command !== "stop") {
    return json({ error: "command skal være start eller stop." }, 400);
  }
  const locked = body.locked;

  const [{ data: vehicle, error: vehicleError }, { data: caller, error: callerError }] = await Promise.all([
    admin
      .from("vehicle_profiles")
      .select("costumer_id, blocked_at")
      .eq("vehicle_id", vehicleId)
      .maybeSingle<{ costumer_id: string | null; blocked_at: string | null }>(),
    admin
      .from("user_profiles")
      .select("role, costumer_id, department_id, deleted_at")
      .eq("user_id", authResult.userId)
      .maybeSingle<{ role: string; costumer_id: string | null; department_id: string | null; deleted_at: string | null }>(),
  ]);
  if (vehicleError) {
    return json({ error: `Kunne ikke slå køretøjet op: ${vehicleError.message}` }, 500);
  }
  if (callerError) {
    return json({ error: `Kunne ikke slå brugeren op: ${callerError.message}` }, 500);
  }
  if (!vehicle) {
    return json({ error: "Køretøjet blev ikke fundet." }, 404);
  }

  // An archived user (delete-user.mts bans the login AND sets deleted_at)
  // can still hold a valid access token until it expires (up to ~1 hour) —
  // requireUser alone only proves the token is valid, so refuse them here.
  if (!caller || caller.deleted_at) {
    return json({ error: "Din bruger er ikke længere aktiv." }, 403);
  }

  const isSysadm = isSysadmRole(caller.role);
  const isAdmin = isAnyAdminRole(caller.role);

  let command = body.command ?? (locked ? "stop" : "start");

  if (isSysadm) {
    // full access, any vehicle
  } else if (isAdmin) {
    if (!caller?.costumer_id || caller.costumer_id !== vehicle.costumer_id) {
      return json({ error: "Du har ikke adgang til dette køretøj." }, 403);
    }
    // Same rule as RLS (can_access_department): a regular admin acts only on
    // vehicles of their Hjemmeafdeling or granted departments, not every
    // vehicle of the costumer (code review 2026-12-27, M1).
    try {
      const ownDepartments = await findOwnDepartmentIds(admin, { userId: authResult.userId, departmentId: caller.department_id });
      if (!(await isVehicleInDepartments(admin, vehicleId, ownDepartments))) {
        return json({ error: OUTSIDE_OWN_DEPARTMENTS_ERROR }, 403);
      }
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Ukendt fejl." }, 500);
    }
  } else {
    // Regular user or receptionist: only the admin-only Bloker/Frigiv flow ever needs a
    // command that diverges from the plain locked->command mapping — force
    // it back to the default so an authorized `locked` value can't be paired
    // with a physically opposite `command` (see this file's header comment).
    command = locked ? "stop" : "start";

    // Same costumer scoping as the admin branch above, checked before
    // trusting any booking: bookings' own RLS now also requires the booked
    // vehicle to belong to the booking's department (see
    // bookings_restore_tillad_flags_and_vehicle_department_check.sql), but a
    // booking row alone must never be enough to unlock another costumer's
    // vehicle — e.g. one inserted before that policy existed.
    if (!caller?.costumer_id || caller.costumer_id !== vehicle.costumer_id) {
      return json({ error: "Du har ikke adgang til dette køretøj." }, 403);
    }

    let authorized: boolean;
    try {
      const context = await loadLockContext(admin, vehicleId);
      const requiredFlag = locked ? "lockEnabled" : "unlockEnabled";
      // A receptionist locks/unlocks on a drop-in guest's behalf: any drop-in
      // booking in one of their own departments counts as "theirs", with
      // exactly the guest's own window rules (user decision 2026-12-08).
      // Everyone else: only their own bookings.
      let isOwn: (b: VehicleBooking) => boolean = (b) => b.user_id === authResult.userId;
      if (isReceptionistRole(caller.role)) {
        const ownDepartments = await findOwnDepartmentIds(admin, { userId: authResult.userId, departmentId: caller.department_id });
        isOwn = (b) => Boolean(b.is_guest) && Boolean(b.department_id) && ownDepartments.has(b.department_id!);
      }
      authorized = anyOwnBookingAllows(context, isOwn, (state) => state[requiredFlag]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ukendt fejl.";
      return json({ error: message }, 500);
    }
    if (!authorized) {
      return json({ error: "Du har ikke adgang til at låse/låse op for dette køretøj lige nu." }, 403);
    }
  }

  // A blocked vehicle ("Bloker køretøj", vehicle_profiles.blocked_at) has its
  // startspærre on, and "start" is the command that switches it off. Only the
  // admin's explicit Frigiv køretøj (an admin request with `command: "start"`)
  // may send it; a plain Lås op from anyone — a booking's user, a
  // receptionist, or an admin pressing Lås op — would otherwise make the car
  // drivable while the app still shows it as blocked.
  const isExplicitRelease = isAdmin && body.command === "start";
  if (vehicle.blocked_at && command === "start" && !isExplicitRelease) {
    return json({ error: "Køretøjet er blokeret og kan ikke låses op. Kontakt en administrator." }, 403);
  }

  // Real 2hire command first, then the history row (signal_value records
  // the driver's user_id — "who drove") and the persisted `locked` flag —
  // see sendAndRecordLock. Expected to fail for any vehicle never actually
  // registered with 2hire; surfaced as a normal error.
  const result = await sendAndRecordLock(admin, {
    vehicleId,
    costumerId: vehicle.costumer_id,
    command,
    locked,
    actor: { user_id: authResult.userId },
    logTag: "set-vehicle-lock",
    // Logged-in users may lock/unlock a staging mirror customer's real cars (live demo customer); guest links may not.
    allowMirror: true,
  });
  if (!result.ok) {
    return json({ error: result.error }, result.status);
  }

  return json({ ok: true, locked }, 200);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("set-vehicle-lock", functionHandler);
