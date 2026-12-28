// Netlify Function: ARCHIVES a user rather than deleting them — bans their
// Supabase Auth account (so they can no longer log in at all) and marks
// their `user_profiles` row with `deleted_at` instead of removing it. This
// used to be a real hard delete, but user_profiles.user_id has no
// ON DELETE CASCADE anywhere referencing it (bookings, user_settings,
// user_departments all use plain FKs), so deleting the row outright either
// required destroying that history first or failed with a foreign-key
// violation the moment the user had any bookings — and even for the rows
// it COULD clean up, a real delete would erase a departed employee's
// reservation history from anyone else's view too (bookings resolves the
// booker's name/email via a live join to user_profiles). Archiving instead
// means nothing ever needs to be deleted here: the row stays, so every
// existing FK reference keeps resolving exactly as before.
//
// Auth-account handling: bans (admin.auth.admin.updateUserById with a
// ~100-year ban_duration) rather than calling admin.auth.admin.deleteUser —
// the FK from user_profiles.user_id to auth.users.id isn't defined in any
// tracked migration (it was set up via the Supabase dashboard), so its
// ON DELETE behavior is unknown; banning never touches auth.users' row
// lifecycle at all, sidestepping that risk entirely.
//
// Uses the service-role key, which bypasses RLS entirely — so the
// department-scoping the old client-side delete relied on
// (user_profiles_delete_admin_own_department, see supabase/rls_policies.sql)
// is re-checked explicitly here, otherwise any admin could archive any
// department's user through this endpoint. Also refuses to archive a
// department's last remaining non-archived admin — doing so would leave no
// one able to manage that department's users at all, since only an admin
// can create another admin.
import { getAdminClient } from "./_shared/adminClient.js";
import { requireAdmin } from "./_shared/serverAuth.js";
import { checkUserRemoval } from "./_shared/userRemoval.js";
import { json } from "./_shared/http.js";
import { withErrorReporting } from "./_shared/errorReport.js";
import { asUuid } from "../../src/lib/requestValidation.js";

type DeleteUserBody = { userId?: string };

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

  let body: DeleteUserBody;
  try {
    body = (await req.json()) as DeleteUserBody;
  } catch {
    return json({ error: "Ugyldig anmodning." }, 400);
  }

  const targetUserId = asUuid(body.userId);
  if (!targetUserId) {
    return json({ error: "userId er påkrævet." }, 400);
  }

  // Who may block whom (own departments only, never a sysadm for a regular
  // admin, never the last active admin/sysadm): _shared/userRemoval.ts,
  // shared with purge-user.mts. Checked before any mutation.
  const check = await checkUserRemoval(admin, authResult.userId, targetUserId, { protectLastAdmin: true });
  if (!check.ok) {
    return json({ error: check.error }, check.status);
  }
  if (check.target.deleted_at) {
    return json({ error: "Brugeren er allerede arkiveret." }, 409);
  }

  // Bans the auth account rather than deleting it — sidesteps the unknown
  // ON DELETE behavior of the untracked auth.users -> user_profiles FK
  // entirely, since auth.users' row is never touched destructively.
  // 876000h ≈ 100 years — Supabase has no literal "forever" ban_duration.
  const { error: banError } = await admin.auth.admin.updateUserById(targetUserId, {
    ban_duration: "876000h",
  });
  if (banError) {
    return json({ error: `Kunne ikke spærre login-kontoen: ${banError.message}` }, 500);
  }

  // Archives the profile row (UPDATE, not DELETE) — bookings/user_settings/
  // user_departments all keep resolving against it unchanged, so no
  // FK-ordering cleanup is needed, unlike the hard-delete path this replaces.
  const { error: archiveError } = await admin
    .from("user_profiles")
    .update({ deleted_at: new Date().toISOString() })
    .eq("user_id", targetUserId);
  if (archiveError) {
    console.error("[delete-user] archive failed after the auth account was already banned:", archiveError);
    return json({ error: archiveError.message }, 500);
  }

  return json({ ok: true }, 200);
};

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("delete-user", functionHandler);
