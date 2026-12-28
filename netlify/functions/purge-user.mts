// Netlify Function: permanently deletes a BLOCKED user ("Slet" on
// UserDetailsPage, 2026-12-28). The flow is two steps on purpose: first
// "Bloker adgang" (delete-user.mts: bans the login, archives the profile,
// reversible), then "Slet", which can't be undone.
//
// The delete itself is one database transaction, public.purge_user()
// (supabase/purge_user.sql): the login, profile, department links and
// personal settings all go, or nothing does. A user with reservations is
// only deleted together with them: without deleteBookings the call changes
// nothing and answers 409 { hasBookings: N }, so the page can ask whether to
// delete them too; with deleteBookings: true, the user's reservations (and
// their drop-in guests and guest log) are deleted first.
//
// Who may delete whom: the same checks as blocking (_shared/userRemoval.ts),
// without the last-admin rule (a blocked admin already doesn't cover their
// department). Nobody can delete themselves.
import { getAdminClient } from "./_shared/adminClient.js";
import { requireAdmin } from "./_shared/serverAuth.js";
import { checkUserRemoval } from "./_shared/userRemoval.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";
import { asUuid } from "../../src/lib/requestValidation.js";

type PurgeUserBody = { userId?: string; deleteBookings?: boolean };

/** What public.purge_user() answers. */
type PurgeResult = { result: "purged" | "not_found" | "not_blocked" | "has_bookings"; bookings: number };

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

  let body: PurgeUserBody;
  try {
    body = (await req.json()) as PurgeUserBody;
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }
  const targetUserId = asUuid(body.userId);
  if (!targetUserId) {
    return json({ error: "userId er påkrævet." }, 400);
  }
  if (targetUserId === authResult.userId) {
    return json({ error: "Du kan ikke slette dig selv." }, 403);
  }

  const check = await checkUserRemoval(admin, authResult.userId, targetUserId, { protectLastAdmin: false });
  if (!check.ok) {
    return json({ error: check.error }, check.status);
  }
  if (!check.target.deleted_at) {
    return json({ error: "Brugeren skal blokeres, før den kan slettes." }, 409);
  }

  const { data, error } = await admin.rpc("purge_user", { p_user_id: targetUserId, p_delete_bookings: body.deleteBookings === true });
  if (error) {
    return json({ error: `Kunne ikke slette brugeren: ${error.message}` }, 500);
  }
  const outcome = data as PurgeResult;
  switch (outcome.result) {
    case "purged":
      return json({ ok: true, deletedBookings: outcome.bookings }, 200);
    case "has_bookings":
      return json({ error: `Brugeren har ${outcome.bookings} reservationer.`, hasBookings: outcome.bookings }, 409);
    case "not_blocked":
      return json({ error: "Brugeren skal blokeres, før den kan slettes." }, 409);
    case "not_found":
      return json({ error: "Brugeren findes ikke." }, 404);
  }
  return json({ error: "Uventet svar fra databasen." }, 500);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("purge-user", functionHandler);
