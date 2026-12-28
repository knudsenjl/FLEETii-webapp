// Netlify Function: "Slet kunde" — the final, IRREVERSIBLE step in the
// costumer lifecycle (Archive user -> Deaktiver kunde -> Slet kunde). Wipes
// every trace of a costumer's data (bookings, vehicles, settings,
// department/user grants, user profiles, departments, the costumer row
// itself) via the purge_costumer SQL function
// (supabase/applied/costumer_purge_function.sql — SECURITY DEFINER, execute
// revoked from anon/authenticated, callable only from here via the
// service-role client), then deletes every affected user's Supabase Auth
// account.
//
// Two preconditions, both enforced here rather than trusting the client:
//   - The costumer's access must already be blocked (see costumers_add_
//     deactivated_at.sql / "Bloker kundens adgang") — a live costumer whose users
//     could otherwise be actively logged in shouldn't be purged in one step.
//   - The caller must type the costumer's exact name to confirm (mirrors
//     CostumerDetailsPage.tsx's typed-confirmation UI) — this is the one
//     truly irreversible action in the whole app, unlike archiving a user
//     (data survives) or deactivating a costumer (reversible).
//
// Sysadms are never purged: their costumer_id is only a leftover scope
// pointer from the retired Data Filter, not a membership. purge_costumer resets any sysadm pointing at
// this costumer to "Alle" instead (see purge_costumer_spare_sysadm.sql), and
// they're left out of the logged e-mail list below for the same reason.
//
// Ordering: costumer_purge_log is written FIRST (a recovery trail — the
// affected emails/user_ids are recoverable from it even if the auth-account
// deletion loop below fails partway through), then purge_costumer runs
// (SQL-first — if it fails, nothing was touched, fully retryable), and only
// then are the auth accounts deleted (best-effort per user; a failure here
// just leaves harmless orphaned auth.users rows with no matching profile,
// recoverable from costumer_purge_log if it ever matters).
import { getAdminClient } from "./_shared/adminClient.js";
import { requireSysadm } from "./_shared/serverAuth.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";
import { mapWithConcurrency } from "./_shared/concurrency.js";

type DeleteCostumerBody = { costumerId?: string; confirmName?: string };

/** Auth users deleted at the same time after the purge. */
const AUTH_DELETE_CONCURRENCY = 5;

const functionHandler = async (req: Request) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authResult = await requireSysadm(req);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }

  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) {
    return json({ error: adminClientResult.error }, adminClientResult.status);
  }
  const { admin } = adminClientResult;

  let body: DeleteCostumerBody;
  try {
    body = (await req.json()) as DeleteCostumerBody;
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }

  const targetCostumerId = body.costumerId;
  if (!targetCostumerId) {
    return json({ error: "costumerId er påkrævet." }, 400);
  }


  const { data: costumer, error: costumerError } = await admin
    .from("costumers")
    .select("costumer_id, name, deactivated_at")
    .eq("costumer_id", targetCostumerId)
    .maybeSingle<{ costumer_id: string; name: string | null; deactivated_at: string | null }>();

  if (costumerError) {
    return json({ error: costumerError.message }, 500);
  }
  if (!costumer) {
    return json({ error: "Kunden findes ikke." }, 404);
  }
  if (!costumer.deactivated_at) {
    return json({ error: "Kundens adgang skal blokeres først." }, 409);
  }
  // costumer.name is nullable in the schema — if it were ever null/empty,
  // comparing against "" would let an empty confirmName trivially "match",
  // defeating the whole point of requiring typed confirmation for the one
  // irreversible action in the app. Refuse outright instead.
  const trimmedName = (costumer.name ?? "").trim();
  if (!trimmedName || (body.confirmName ?? "").trim() !== trimmedName) {
    return json({ error: "Det indtastede navn matcher ikke kundens navn." }, 400);
  }

  const { data: affectedUsers, error: usersError } = await admin
    .from("user_profiles")
    .select("user_id, email")
    .eq("costumer_id", targetCostumerId)
    .neq("role", "sysadm")
    .returns<{ user_id: string; email: string | null }[]>();
  if (usersError) {
    return json({ error: usersError.message }, 500);
  }

  const { error: logError } = await admin.from("costumer_purge_log").insert({
    costumer_id: costumer.costumer_id,
    costumer_name: costumer.name,
    user_emails: (affectedUsers ?? []).map((u) => u.email).filter((email): email is string => Boolean(email)),
  });
  if (logError) {
    return json({ error: `Kunne ikke logge sletningen: ${logError.message}` }, 500);
  }

  const { data: purgedRows, error: purgeError } = await admin.rpc("purge_costumer", {
    target_costumer_id: targetCostumerId,
  });
  if (purgeError) {
    return json({ error: purgeError.message }, 500);
  }

  const purgedUserIds = ((purgedRows ?? []) as { purged_user_id: string }[]).map((row) => row.purged_user_id);

  // A few auth deletions at a time (code review 2026-12-27, L22): one after
  // the other, a costumer with many users could run past Netlify's Function
  // time limit after the purge had already happened.
  const deletionResults = await mapWithConcurrency(purgedUserIds, AUTH_DELETE_CONCURRENCY, async (userId) => {
    const { error: deleteAuthError } = await admin.auth.admin.deleteUser(userId);
    if (!deleteAuthError) return null;
    console.error(`[delete-costumer] failed to delete auth user ${userId} after a successful purge:`, deleteAuthError);
    return deleteAuthError.message;
  });
  const authDeletionErrors = deletionResults.filter((message): message is string => message !== null);

  return new Response(
    JSON.stringify({ ok: true, purgedUserCount: purgedUserIds.length, authDeletionErrors }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("delete-costumer", functionHandler);
