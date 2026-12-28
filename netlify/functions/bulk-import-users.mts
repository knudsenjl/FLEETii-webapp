// Netlify Function: bulk-creates Brugere from a customer-supplied CSV or
// JSON file — the file-based sibling of create-user.mts, reusing the exact
// same account-creation mechanics (_shared/userAccount.ts: a random
// per-user temporary password, must_change_password, retried auth-user creation,
// welcome email) but processing many rows in one request instead of one
// form submission. Unlike create-user.mts, this ALSO inserts into
// user_departments itself (see UserDetailsPage.tsx's own comment on that
// gap) — there's no client-side follow-up step here to do it afterward like
// the single-user admin UI has. An unrecognized "Afdeling" name just
// creates that department (see _shared/departmentLookup.ts), same as the
// vehicle import.
//
// Rows are processed sequentially, not in parallel — partly to keep
// findOrCreateDepartment's read-then-maybe-insert race-free within one
// batch (two rows naming the same brand-new department can't both "miss"
// the SELECT if they run one after another), and partly to avoid hammering
// Supabase's Auth API with a burst of concurrent createUser calls. A failed
// row is recorded and skipped — it does not abort the rest of the batch,
// matching 2hire-register-vehicle.mts's own "report per-row, don't abort"
// precedent for a similarly non-transactional multi-step write.
import type { SupabaseClient } from "@supabase/supabase-js";
import { asNormalizedNumberString, asTrimmedString } from "../../src/lib/requestValidation.js";
import { parseImportFile, type ImportRow } from "../../src/lib/bulkImportParsing.js";
import { getAdminClient } from "./_shared/adminClient.js";
import { isSysadmRole, requireAdmin } from "./_shared/serverAuth.js";
import { sendMail } from "./_shared/mailer.js";
import { buildImportDepartmentScope, resolveDepartmentNames, scopeImportDepartment, type DepartmentResolution, type ImportDepartmentScope } from "./_shared/departmentLookup.js";
import { mapWithConcurrency } from "./_shared/concurrency.js";
import { buildWelcomeEmailHtml, createAuthUserWithRetry, generateTemporaryPassword, welcomeManualLinks, type Role } from "./_shared/userAccount.js";
import { json } from "./_shared/http.js";
import { siteUrl } from "./_shared/siteUrl.js";
import { withErrorReporting } from "./_shared/errorReport.js";

type BulkImportUsersBody = {
  format?: "csv" | "json";
  fileContent?: string;
  /** Only consulted for a caller with role "sysadm" — a regular admin always imports into their own costumer (see below), same anti-tampering reasoning as create-user.mts's department check. */
  costumerId?: string;
  /** The department the import page was working in: rows with a blank Afdeling go there. Checked against the caller's departments (sysadm: the costumer's). */
  defaultDepartmentId?: string;
};

type RowResult = { row: number; success: boolean; userId?: string; error?: string };

/**
 * Rows imported at the same time. One at a time let a few dozen rows run
 * past Netlify's Function time limit (each row waits on Supabase Auth and,
 * for users, an SMTP welcome e-mail); 4 keeps SMTP/Auth comfortable while
 * cutting the wall-clock time about fourfold (code review 2026-09-26).
 */
const IMPORT_CONCURRENCY = 4;

/** "user"/"admin" case-insensitively, or the Danish UI labels "Bruger"/"Administrator" — the template accepts either. Blank defaults to "user", matching create-user.mts's own default. Anything else is invalid. */
function normalizeRole(value: string | undefined): Role | null {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "") return "user";
  if (normalized === "user" || normalized === "bruger") return "user";
  if (normalized === "admin" || normalized === "administrator") return "admin";
  return null;
}

/**
 * POST { format: "csv"|"json", fileContent, costumerId? } as an
 * authenticated admin (see requireAdmin). Parses fileContent into rows
 * (Email required; Navn/Telefon/Bruger-ID/Afdeling/Rolle optional — see
 * public/templates/bulk-import/brugere-template.csv, also linked from
 * ImportUsersPage.tsx), resolves the batch's target
 * costumer (own costumer for a regular admin, required costumerId for a
 * sysadm), then creates one auth user + user_profiles row +
 * user_departments grant per row, continuing past individual row failures.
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

  let body: BulkImportUsersBody;
  try {
    body = (await req.json()) as BulkImportUsersBody;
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
    .select("costumer_id, department_id, role")
    .eq("user_id", authResult.userId)
    .maybeSingle<{ costumer_id: string | null; department_id: string | null; role: string }>();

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

  const loginUrl = siteUrl();

  // Each distinct department is looked up (or created) once, up front and
  // in order — only for rows that would reach that step (valid Email and
  // Rolle), same as before — so the concurrent rows below never race to
  // create the same new department.
  const departments = await resolveDepartmentNames(
    admin,
    rows
      .filter((row) => asTrimmedString(row.Email) && normalizeRole(asTrimmedString(row.Rolle)))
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
    ...(await importUserRow(admin, row, { costumerId, departments, departmentScope, loginUrl })),
  }));

  const successCount = results.filter((r) => r.success).length;
  return new Response(
    JSON.stringify({ results, successCount, failureCount: results.length - successCount }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
};

async function importUserRow(
  admin: SupabaseClient,
  row: ImportRow,
  ctx: { costumerId: string; departments: Map<string, DepartmentResolution>; departmentScope: ImportDepartmentScope; loginUrl: string | null },
): Promise<Omit<RowResult, "row">> {
  const email = asTrimmedString(row.Email);
  if (!email) {
    return { success: false, error: "Email mangler." };
  }

  const role = normalizeRole(asTrimmedString(row.Rolle));
  if (!role) {
    return { success: false, error: 'Rolle skal være "Bruger"/"user" eller "Administrator"/"admin".' };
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

  // Per-row random password — never shared between accounts (see
  // generateTemporaryPassword's doc comment).
  const temporaryPassword = generateTemporaryPassword();
  const { data: created, error: createError } = await createAuthUserWithRetry(
    admin,
    { email, password: temporaryPassword },
    "bulk-import-users",
  );
  if (createError || !created?.user) {
    return { success: false, error: createError?.message ?? "Kunne ikke oprette bruger." };
  }

  const { error: profileError } = await admin.from("user_profiles").upsert({
    user_id: created.user.id,
    email,
    full_name: asTrimmedString(row.Navn) || null,
    phone: asNormalizedNumberString(row.Telefon) || null,
    user_ident: asTrimmedString(row["Bruger-ID"]) || null,
    department_id: departmentId,
    costumer_id: ctx.costumerId,
    role,
  });
  if (profileError) {
    // Same rollback as create-user.mts — don't leave an auth account with
    // no matching profile and no way to retry under the same email.
    const { error: rollbackError } = await admin.auth.admin.deleteUser(created.user.id);
    if (rollbackError) {
      console.error("[bulk-import-users] rollback of created user failed:", rollbackError);
    }
    return { success: false, error: profileError.message };
  }

  // Not fatal to the row — the account and profile are already good;
  // surfaced below so the caller knows this one grant needs a manual
  // follow-up, rather than silently losing it. Deliberately does NOT return
  // early: the welcome email below still has to go out, since it's the only
  // place this account's random temporary password is ever communicated.
  let grantWarning: string | undefined;
  if (departmentId) {
    const { error: grantError } = await admin
      .from("user_departments")
      .upsert(
        { user_id: created.user.id, department_id: departmentId },
        { onConflict: "user_id,department_id", ignoreDuplicates: true },
      );
    if (grantError) {
      grantWarning = `Bruger oprettet, men tildeling af afdeling fejlede: ${grantError.message}`;
    }
  }

  const emailResult = await sendMail({
    to: email,
    subject: "Din FLEETii-konto er oprettet",
    // Manuals by role (user: Bruger; admin: + Administrator) — see welcomeManualLinks.
    html: buildWelcomeEmailHtml({ role, email, password: temporaryPassword, loginUrl: ctx.loginUrl, manuals: welcomeManualLinks(role, ctx.loginUrl) }),
  });
  if (!emailResult.ok) {
    console.error(`[bulk-import-users] welcome email failed for ${email} (account was still created):`, emailResult.error);
  }

  return grantWarning ? { success: true, userId: created.user.id, error: grantWarning } : { success: true, userId: created.user.id };
}

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("bulk-import-users", functionHandler);
