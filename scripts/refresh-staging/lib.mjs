// Pure helpers for refresh-staging.mjs (the "Refresh staging from
// production" GitHub Action, see doc/staging-refresh.md). Kept free of any
// database access so they can be unit-tested (lib.test.mjs): which database a
// connection string points at, the run's inputs, schema comparison and SQL
// quoting. Added 2026-12-22.

/** Supabase project ref of the production database (app.fleetii.dk). */
export const PRODUCTION_REF = "adjnqjziyblusrruqigt";
/** Supabase project ref of the staging database (dev.fleetii.dk). */
export const STAGING_REF = "owbbihnbocuczbdogzxv";

/**
 * Checks that a connection string points at the expected Supabase project and
 * not at the other one, and returns it ready for node-postgres.
 *
 * A Supabase connection string names its project either in the host (direct
 * connection: db.<ref>.supabase.co) or in the user name (pooler:
 * <role>.<ref>@aws-...pooler.supabase.com). Anything else is refused, so a
 * swapped or mistyped secret can never make the script write to production.
 *
 * `sslmode` is removed from the query string: node-postgres lets it override
 * the explicit `ssl` option the script passes (see connect() there).
 */
export function checkConnectionTarget(rawUrl, expectedRef, otherRef, label) {
  if (!rawUrl) throw new Error(`${label}: connection string is missing (GitHub secret not set?)`);
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`${label}: connection string is not a valid URL`);
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Error(`${label}: connection string must start with postgresql://`);
  }
  const where = `${decodeURIComponent(url.username)}@${url.hostname}`;
  if (where.includes(otherRef)) {
    throw new Error(`${label}: connection string points at the wrong project (${otherRef})`);
  }
  if (!where.includes(expectedRef)) {
    throw new Error(`${label}: connection string does not name project ${expectedRef}`);
  }
  url.searchParams.delete("sslmode");
  return url.toString();
}

/** Days of vehicle_signal_history to copy: a whole number 1–365, or null when empty (then staging's own signal_days setting applies, see refresh-staging.mjs). */
export function parseSignalDays(value) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) throw new Error(`SIGNAL_DAYS must be a whole number, got "${text}"`);
  const days = Number(text);
  if (days < 1 || days > 365) throw new Error(`SIGNAL_DAYS must be between 1 and 365, got ${days}`);
  return days;
}

/** Whether this is a dry run (everything done, then rolled back). Only the exact text "false" makes it a real run. */
export function parseDryRun(value) {
  return String(value ?? "").trim().toLowerCase() !== "false";
}

/**
 * Compares the column lists of the copied tables in both databases.
 * Each argument maps a table name to its columns as "name type" strings, in
 * any order. Returns one human-readable line per difference (empty = same).
 */
export function diffColumns(production, staging) {
  const problems = [];
  for (const table of Object.keys(production).sort()) {
    const prodCols = production[table] ?? [];
    const stagingCols = staging[table];
    if (!stagingCols || stagingCols.length === 0) {
      problems.push(`${table}: missing on staging`);
      continue;
    }
    if (prodCols.length === 0) {
      problems.push(`${table}: missing on production`);
      continue;
    }
    const prodSet = new Set(prodCols);
    const stagingSet = new Set(stagingCols);
    for (const col of prodCols) if (!stagingSet.has(col)) problems.push(`${table}: only on production: ${col}`);
    for (const col of stagingCols) if (!prodSet.has(col)) problems.push(`${table}: only on staging: ${col}`);
  }
  return problems;
}

/** Quotes an SQL identifier (a column name read from the catalog). */
export function quoteIdent(name) {
  return `"${String(name).replaceAll('"', '""')}"`;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An SQL uuid[] literal for the given ids, e.g. '{a,b}'::uuid[]. Used inside
 * a COPY (query) TO STDOUT, which can't take bind parameters. Every id is
 * checked to be a plain uuid first, so nothing else can get into the SQL.
 */
export function uuidArrayLiteral(ids) {
  for (const id of ids) {
    if (!UUID_PATTERN.test(String(id))) throw new Error(`Not a uuid: ${String(id).slice(0, 40)}`);
  }
  return `'{${ids.join(",")}}'::uuid[]`;
}
