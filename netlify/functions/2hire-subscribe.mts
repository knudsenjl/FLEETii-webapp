// Netlify Function: admin-triggered setup action that subscribes this
// deployment's 2hire-webhook.mts URL to a vehicle's generic AND specific
// signals (see _shared/twoHireClient.ts). Two modes, selected by an
// optional costumerId in the POST body:
//   - costumerId present: subscribes JUST that one costumer's own
//     twohire_client_id/twohire_client_secret — the new path, called from
//     CostumerDetailsPage.tsx right after a sysadm saves a new
//     costumer's 2hire credentials (see its pendingTwoHireRegistration
//     flow), so onboarding doesn't need a developer's manual console call.
//     Requires sysadm specifically (requireSysadm), not just
//     any admin, since that's the only caller.
//   - costumerId absent: unchanged full-fan-out behavior — every costumer
//     with credentials configured, plus the global credential. Still
//     reachable only via a manual browser-console call (not from any page)
//     for bulk/recovery re-subscription (e.g. after deploying to a new
//     environment, or if 2hire ever requires re-subscription — their docs
//     don't document a lease/expiry, so this stays a manual, repeatable
//     action rather than something run automatically on every deploy).
//     Requires sysadm, same as the single-costumer path — this loop
//     touches EVERY costumer's own 2hire subscription, so a regular
//     costumer admin (who only ever administers their own costumer
//     elsewhere in this app) must never be able to trigger it just by
//     POSTing with no body.
//
// Per the "per-costumer 2hire credentials" plan: under per-sub-account
// credentials, one subscribe call only covers whatever account authenticated
// it — the full-fan-out mode is a LOOP, one call per costumer that has its
// own credentials configured, plus one more using the global credential
// (covers the master account itself — see getGlobalCredentials). The
// webhook secret/
// callback URL stay single and shared across every subscription (see
// twoHireCredentials.ts's own header comment), so there's no per-costumer
// disambiguation needed on the receiving end. Both modes keep going on a
// per-subscription failure (log + collect, same "keep going, surface what
// failed" pattern as FleetiiAdministrationPage.tsx's bulk-migration loop)
// rather than aborting the whole run because one credential is bad.
//
// Unsubscribes before every subscribe (2026-09-10): live production logs
// showed the SAME signal reading being delivered twice, one correctly
// signed and one not, seconds apart — consistent with a stale registration
// from an earlier subscribe call never having been cleared, still firing
// alongside the current one. See setWebhookSubscription's own doc comment
// in twoHireClient.ts. The unsubscribe step is best-effort and never
// surfaced as a failure on its own (there being nothing to unsubscribe yet
// is the normal case for a costumer's very first run).
import { getAdminClient } from "./_shared/adminClient.js";
import { requireSysadm } from "./_shared/serverAuth.js";
import {
  getGlobalCredentials,
  subscribeToGenericSignals,
  subscribeToSpecificSignal,
  unsubscribeFromGenericSignals,
  unsubscribeFromSpecificSignal,
  TRACKED_SPECIFIC_SIGNALS,
  type TwoHireCredentials,
} from "./_shared/twoHireClient.js";
import { json } from "./_shared/http.js";
import { isStagingEnvironment } from "./_shared/environment.js";
import { loadMirrorLogins, sharesMirrorLogin } from "./_shared/twoHireCredentials.js";
import { withErrorReporting } from "./_shared/errorReport.js";
import { mapWithConcurrency } from "./_shared/concurrency.js";

type SubscribeBody = { costumerId?: string };

/** Defensive JSON body parse — this function has always been callable with NO body at all (the existing full-fan-out console workflow), so an empty/missing body must fall through to `{}` rather than 400ing, unlike delete-costumer.mts's body (which is always required). */
async function parseBody(req: Request): Promise<SubscribeBody> {
  const text = await req.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as SubscribeBody;
  } catch {
    return {};
  }
}

/** (subscription, topic) pairs registered with 2hire at the same time. */
const SUBSCRIBE_CONCURRENCY = 4;

const functionHandler = async (req: Request) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const body = await parseBody(req);
  const targetCostumerId = body.costumerId?.trim() || null;

  // sysadm either way — the single-costumer path is admin-management
  // tooling (CostumerDetailsPage), and the full-fan-out path touches EVERY
  // costumer's own 2hire subscription, so neither should be reachable by a
  // regular costumer admin.
  const authResult = await requireSysadm(req);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }

  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) {
    return json({ error: adminClientResult.error }, adminClientResult.status);
  }
  const { admin } = adminClientResult;

  const callbackUrl = `${new URL(req.url).origin}/.netlify/functions/2hire-webhook`;

  let subscriptions: { label: string; credentials: TwoHireCredentials }[];
  // Staging: production's logins for the mirrored cars. A customer whose own
  // columns hold one of them is never subscribed: subscribing (which
  // unsubscribes first) would take production's webhook away. Checked on the
  // login itself since 2026-12-29, when a mirror customer could get its own
  // test login for its other cars.
  const mirrorLogins = isStagingEnvironment() ? await loadMirrorLogins(admin) : [];

  if (targetCostumerId) {
    // Re-query rather than trust anything echoed from the client — confirms
    // exactly what's persisted, moments after the caller's own save.
    const { data: costumer, error: costumerError } = await admin
      .from("costumers")
      .select("costumer_id, name, demo, twohire_client_id, twohire_client_secret")
      .eq("costumer_id", targetCostumerId)
      .maybeSingle<{
        costumer_id: string;
        name: string | null;
        demo: boolean | null;
        twohire_client_id: string | null;
        twohire_client_secret: string | null;
      }>();
    if (costumerError) {
      return json({ error: costumerError.message }, 500);
    }
    if (!costumer) {
      return json({ error: "Kunden findes ikke." }, 404);
    }
    // Staging: only demo customers may use 2hire (same rule as resolveTwoHireCredentials; this Function reads the credentials itself).
    if (isStagingEnvironment() && costumer.demo !== true) {
      return json({ error: "På staging bruges 2hire kun til demo-kunder." }, 409);
    }
    // See mirrorLogins above.
    if (sharesMirrorLogin(costumer.twohire_client_id, mirrorLogins)) {
      return json({ error: "Kunden bruger produktionens 2hire-adgang; dens webhook styres fra produktion." }, 409);
    }
    if (!costumer.twohire_client_id || !costumer.twohire_client_secret) {
      return json({ error: "Kunden har endnu ikke 2hire-oplysninger." }, 400);
    }
    subscriptions = [
      {
        label: costumer.name ?? costumer.costumer_id,
        credentials: { clientId: costumer.twohire_client_id, clientSecret: costumer.twohire_client_secret },
      },
    ];
  } else {
    let costumerQuery = admin
      .from("costumers")
      .select("costumer_id, name, twohire_client_id, twohire_client_secret")
      .not("twohire_client_id", "is", null)
      .not("twohire_client_secret", "is", null);
    // Staging: only demo customers (see resolveTwoHireCredentials).
    if (isStagingEnvironment()) costumerQuery = costumerQuery.eq("demo", true);
    const { data: costumers, error: costumersError } = await costumerQuery
      .returns<{ costumer_id: string; name: string | null; twohire_client_id: string; twohire_client_secret: string }[]>();
    if (costumersError) {
      return json({ error: costumersError.message }, 500);
    }

    subscriptions = [
      { label: "sysadm (global)", credentials: getGlobalCredentials() },
      ...(costumers ?? [])
        // See mirrorLogins above.
        .filter((costumer) => !sharesMirrorLogin(costumer.twohire_client_id, mirrorLogins))
        .map((costumer) => ({
          label: costumer.name ?? costumer.costumer_id,
          credentials: { clientId: costumer.twohire_client_id, clientSecret: costumer.twohire_client_secret },
        })),
    ];
  }

  // Each subscription needs every topic registered separately — the generic
  // wildcard plus one topic per tracked specific signal (2hire has no
  // wildcard for "specific"; see TRACKED_SPECIFIC_SIGNALS). 2hire treats them
  // as independent subscriptions, so one succeeding doesn't imply another
  // did. All attempted regardless (same "keep going, surface what failed"
  // pattern as the outer loop).
  const topics: {
    label: string;
    subscribe: typeof subscribeToGenericSignals;
    unsubscribe: typeof unsubscribeFromGenericSignals;
  }[] = [
    { label: "generic", subscribe: subscribeToGenericSignals, unsubscribe: unsubscribeFromGenericSignals },
    ...TRACKED_SPECIFIC_SIGNALS.map((signal) => ({
      label: `specific:${signal}`,
      subscribe: (url: string, credentials: TwoHireCredentials) => subscribeToSpecificSignal(signal, url, credentials),
      unsubscribe: (url: string, credentials: TwoHireCredentials) => unsubscribeFromSpecificSignal(signal, url, credentials),
    })),
  ];

  // Every (subscription, topic) pair, a few at a time (code review
  // 2026-12-27, L22): one after the other, all costumers x all topics could
  // run past Netlify's Function time limit. Each pair still unsubscribes
  // before it subscribes; results keep their order.
  const pairs = subscriptions.flatMap((subscription) => topics.map((topic) => ({ subscription, topic })));
  const pairFailures = await mapWithConcurrency(pairs, SUBSCRIBE_CONCURRENCY, async ({ subscription, topic }) => {
    // Unsubscribe FIRST, best-effort — collapses any registration(s) left
    // over from a previous subscribe call (this app has called subscribe
    // more than once over its life, and 2026-09-10's investigation found
    // live evidence of duplicate deliveries consistent with an old
    // registration never having been cleared, see setWebhookSubscription's
    // own doc comment). "Nothing to unsubscribe" is an expected, common
    // outcome (e.g. the very first time this ever runs for a costumer),
    // so a failure here is logged but never counted as a failure — only a
    // failed SUBSCRIBE (the step that actually matters) counts as one.
    try {
      await topic.unsubscribe(callbackUrl, subscription.credentials);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ukendt fejl.";
      console.warn(
        `[2hire-subscribe] unsubscribe (${topic.label}) failed for ${subscription.label} (continuing to subscribe anyway):`,
        message,
      );
    }

    try {
      await topic.subscribe(callbackUrl, subscription.credentials);
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ukendt fejl.";
      console.warn(
        `[2hire-subscribe] subscribe (${topic.label}) failed for ${subscription.label}:`,
        message,
      );
      return { label: `${subscription.label} (${topic.label})`, error: message };
    }
  });
  const failures = pairFailures.filter((failure): failure is { label: string; error: string } => failure !== null);

  return new Response(
    JSON.stringify({ ok: failures.length === 0, callbackUrl, subscribed: subscriptions.length, failures }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("2hire-subscribe", functionHandler);
