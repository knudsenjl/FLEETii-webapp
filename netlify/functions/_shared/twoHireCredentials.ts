// Resolves WHICH 2hire credential set (see TwoHireCredentials in
// twoHireClient.ts) an operation should authenticate with — the one new
// decision the "per-costumer 2hire credentials" architecture adds on top of
// everything twoHireClient.ts already did. Kept as its own file (not folded
// into twoHireClient.ts) since it needs a Supabase client for the DB lookup,
// while twoHireClient.ts itself stays a plain HTTP client with no DB
// dependency at all.
//
// There is deliberately NO "caller is a sysadm -> global credential" shortcut:
// vehicles live in their costumer's own 2hire sub-account, so even a
// sysadm-initiated operation must authenticate as the TARGET costumer (the
// global credential would register into / address the wrong account).
// The global credential is used only by explicitly cross-costumer sysadm
// tooling that calls getGlobalCredentials() directly.
//
// The rule, in order:
//   1. The TARGET costumer's own sub-account credential — used whenever
//      it's actually configured (both costumers.twohire_client_id AND
//      twohire_client_secret set), in EVERY environment, not just
//      production. This is deliberate: pointing a staging costumer's own
//      columns at the test adapter's credential is what makes this whole
//      per-costumer path testable before touching production at all —
//      previously test mode short-circuited to the global credential
//      unconditionally and never even queried these columns, so there was
//      no way to exercise this branch outside production.
//   2. Not configured — a hard error in EVERY environment (a costumer must
//      never silently borrow the master/global credential just because
//      nobody's set theirs up yet). Staging used to fall back to the global
//      credential here, which masked missing-credential problems until they
//      hit production; a staging costumer that needs to work now needs its
//      own twohire_client_id/secret columns pointed at the test credential.
//
// On staging (since 2026-12-22) one more rule comes first: only a DEMO
// customer (costumers.demo) gets a credential at all. Staging will hold a
// refreshed copy of production; this keeps every 2hire call there — commands,
// registration, deregistration and reads alike, since all of them resolve
// their credential here — away from real customers' cars, even if a real
// customer's credential were somehow present. Refused like a missing
// configuration (TwoHireNotConfiguredError -> 409), so it isn't reported to
// support.
//
// Mirrored cars (staging only, live demo customer, 2026-12-28; per car since
// 2026-12-29): a demo customer with costumers.mirror_of_costumer_id shows some
// of production's own cars, listed in staging_mirrored_vehicles
// (supabase/staging_mirrored_vehicles.sql, filled by the staging refresh).
// For those cars production's 2hire credentials (staging_mirror_credentials)
// are used, on 2hire's PRODUCTION host, and only for callers that opt in with
// `allowMirror` (commands and reads); deregistering them and the drop-in guest
// links stay refused by default. The customer's OTHER cars, and calls about
// no car yet (register, board profiles), use its own columns like any demo
// customer: 2hire's test login. Should those columns still hold production's
// login, they are refused (sharesMirrorLogin), so nothing can be managed in
// production's 2hire account from staging.
import type { SupabaseClient } from "@supabase/supabase-js";
import { TWOHIRE_PRODUCTION_BASE_URL, type TwoHireCredentials } from "./twoHireClient.js";
import { isStagingEnvironment } from "./environment.js";

/**
 * Resolves the 2hire credential set for one operation. `costumerId` is the
 * TARGET costumer — the one whose vehicle/order/sub-account the operation is
 * actually about, not necessarily the caller's own (a sysadm has
 * none of their own, and even a regular admin's target costumer should
 * always be resolved from the actual vehicle/order being acted on, not
 * assumed from the caller's profile — see each calling Function's own
 * comment for how it resolves this). `admin` must be a service-role client
 * (RLS on costumers already restricts SELECT of twohire_client_secret to no
 * client-side role at all — see costumers_add_twohire_credentials.sql —
 * twohire_client_id is separately readable, see
 * costumers_expose_twohire_client_id.sql, but this always goes through a
 * service-role query regardless so both columns come back in one round trip).
 * `vehicleId`: the car the operation is about, or null when there is none yet
 * (registration, board profiles). Required, so no caller can forget that a
 * mirrored car needs other credentials than its customer's.
 * `allowMirror`: see the file comment; false (the default) refuses a mirrored
 * car with TwoHireNotConfiguredError (409, not reported to support).
 */
export async function resolveTwoHireCredentials(
  admin: SupabaseClient,
  opts: { costumerId: string | null; vehicleId: string | null; allowMirror?: boolean },
): Promise<TwoHireCredentials> {
  if (opts.costumerId) {
    const staging = isStagingEnvironment();
    // mirror_of_costumer_id is only read on staging, the only place it's ever set.
    const { data, error } = await admin
      .from("costumers")
      .select(staging ? "name, demo, mirror_of_costumer_id, twohire_client_id, twohire_client_secret" : "name, demo, twohire_client_id, twohire_client_secret")
      .eq("costumer_id", opts.costumerId)
      .maybeSingle<{
        name: string | null;
        demo: boolean | null;
        mirror_of_costumer_id?: string | null;
        twohire_client_id: string | null;
        twohire_client_secret: string | null;
      }>();

    if (error) {
      throw new Error(`Kunne ikke hente 2hire-adgang for kunden: ${error.message}`);
    }
    if (staging && data?.demo !== true) {
      throw new TwoHireNotConfiguredError(`På staging bruges 2hire kun til demo-kunder — ${data?.name ?? "denne kunde"} er ikke en demo-kunde.`);
    }
    if (staging && data?.mirror_of_costumer_id) {
      const mirrorLogins = await loadMirrorLogins(admin);
      if (opts.vehicleId && (await loadMirroredVehicleIds(admin, opts.vehicleId)).has(opts.vehicleId)) {
        if (!opts.allowMirror) {
          throw new TwoHireNotConfiguredError("Køretøjet spejles fra produktion og administreres dér.");
        }
        const login = mirrorLogins.find((l) => l.costumer_id === opts.costumerId);
        if (!login) {
          throw new TwoHireNotConfiguredError(`${data.name ?? "Denne kunde"} mangler produktionens 2hire-adgang — kør en opdatering af staging.`);
        }
        return { clientId: login.client_id, clientSecret: login.client_secret, baseUrl: TWOHIRE_PRODUCTION_BASE_URL };
      }
      if (sharesMirrorLogin(data.twohire_client_id, mirrorLogins)) {
        throw new TwoHireNotConfiguredError(`${data.name ?? "Denne kunde"} har endnu ikke sin egen 2hire-testadgang på staging.`);
      }
    }
    if (data?.twohire_client_id && data?.twohire_client_secret) {
      return { clientId: data.twohire_client_id, clientSecret: data.twohire_client_secret };
    }
    throw new TwoHireNotConfiguredError(`${data?.name ?? "Denne kunde"} har ikke fået konfigureret 2hire-adgang endnu — kontakt FLEETii.`);
  }

  throw new TwoHireNotConfiguredError("Kunne ikke bestemme hvilken kunde denne handling gælder for.");
}

/** One row of staging_mirror_credentials: production's 2hire login for a mirror customer's mirrored cars. */
export interface MirrorLogin {
  costumer_id: string;
  client_id: string;
  client_secret: string;
}

/** Every mirror login on staging (one per mirror customer, so a row or two). Staging only: the table doesn't exist in production. Throws on a failed lookup, so callers never go on without the check. */
export async function loadMirrorLogins(admin: SupabaseClient): Promise<MirrorLogin[]> {
  const { data, error } = await admin
    .from("staging_mirror_credentials")
    .select("costumer_id, client_id, client_secret")
    .returns<MirrorLogin[]>();
  if (error) throw new Error(`Kunne ikke hente spejlede kunders 2hire-adgang: ${error.message}`);
  return data ?? [];
}

/** Whether a customer's own client id is really production's login: such a customer must never manage or subscribe anything in 2hire from staging. */
export function sharesMirrorLogin(clientId: string | null, mirrorLogins: MirrorLogin[]): boolean {
  return clientId !== null && mirrorLogins.some((login) => login.client_id === clientId);
}

/**
 * The ids of the cars mirrored from production, or, with `vehicleId`, just
 * that one if it is mirrored. Always empty off staging, where the table
 * doesn't exist and nothing is mirrored.
 */
export async function loadMirroredVehicleIds(admin: SupabaseClient, vehicleId?: string): Promise<Set<string>> {
  if (!isStagingEnvironment()) return new Set();
  const all = admin.from("staging_mirrored_vehicles").select("vehicle_id");
  const { data, error } = await (vehicleId ? all.eq("vehicle_id", vehicleId) : all).returns<{ vehicle_id: string }[]>();
  if (error) throw new Error(`Kunne ikke slå spejlede køretøjer op: ${error.message}`);
  return new Set((data ?? []).map((row) => row.vehicle_id));
}

/**
 * Thrown by resolveTwoHireCredentials when FLEETii's OWN setup is missing
 * (the costumer has no 2hire credentials, or the vehicle/order has no
 * costumer at all) — a configuration problem to fix in FLEETii, not a 2hire
 * outage. Kept distinct so callers can report it as such (see
 * twoHireErrorStatus) instead of a 502 that looks like 2hire is down.
 */
export class TwoHireNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TwoHireNotConfiguredError";
  }
}

/** HTTP status for an error from resolving credentials or calling 2hire: 409 (Conflict) for missing FLEETii configuration, 502 (Bad Gateway) for everything else — i.e. 2hire itself or the network failing. */
export function twoHireErrorStatus(error: unknown): 409 | 502 {
  return error instanceof TwoHireNotConfiguredError ? 409 : 502;
}
