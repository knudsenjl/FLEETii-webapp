// Refreshes the staging database (dev.fleetii.dk) with a copy of production
// (app.fleetii.dk), keeping staging's own demo customers. Run on demand by
// the "Refresh staging from production" GitHub Action
// (.github/workflows/refresh-staging.yml); the whole procedure, its rules
// and the one-time setup are in doc/staging-refresh.md. Added 2026-12-22.
//
// Environment:
//   PROD_DATABASE_URL     production, as the read-only role staging_refresh_reader
//                         (supabase/staging_refresh_reader.sql)
//   STAGING_DATABASE_URL  staging, as postgres
//   SIGNAL_DAYS           days of vehicle_signal_history to copy; blank = staging's
//                         own setting (staging_settings 'signal_days', default 7 —
//                         supabase/staging_signal_retention.sql)
//   DRY_RUN               anything but "false" = do everything, then roll back
//
// Safety, in short:
// - Production is only ever read: a read-only role, inside a read-only
//   transaction (one snapshot, so the copy is consistent).
// - Both connection strings must name the right Supabase project, staging must
//   answer true to fleetii_is_staging_database(), and production must not
//   have that function.
// - Everything on staging happens in ONE transaction: if any step fails,
//   staging is exactly as it was.
// - Copied production users can't log in, copied customers get demo=false and
//   no 2hire credentials, copied drop-in links stop working.
// - Mirror customers (live demo customer, 2026-12-28): a staging demo
//   customer with costumers.mirror_of_costumer_id gets that production
//   customer's cars (same vehicle ids), while keeping its own departments,
//   users, bookings and settings. The production customer itself is not
//   copied. Which cars are mirrored is kept per car since 2026-12-29
//   (staging_mirrored_vehicles, with production's 2hire login in
//   staging_mirror_credentials; supabase/staging_mirrored_vehicles.sql), so
//   the demo customer's other cars, and its own 2hire login, are left alone.
//   Cars in NOT_MIRRORED_VEHICLE_IDS are never mirrored.
// Nothing personal is printed: only counts and table names.
import pg from "pg";
import { from as copyFrom, to as copyTo } from "pg-copy-streams";
import { pipeline } from "node:stream/promises";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  PRODUCTION_REF,
  STAGING_REF,
  checkConnectionTarget,
  diffColumns,
  parseDryRun,
  parseSignalDays,
  quoteIdent,
  uuidArrayLiteral,
} from "./lib.mjs";

/**
 * The tables copied through a temporary src_* table on staging, in insert
 * order (parents before children). Each is filtered and scrubbed there
 * (prepareSourceRows) before it reaches the real table.
 */
const COPIED_TABLES = [
  ["public", "costumers"],
  ["public", "departments"],
  ["public", "department_settings"],
  ["auth", "users"],
  ["auth", "identities"],
  ["public", "user_profiles"],
  ["public", "user_departments"],
  ["public", "user_settings"],
  ["public", "vehicle_profiles"],
  ["public", "vehicle_departments"],
  ["public", "bookings"],
  ["public", "booking_guests"],
  ["public", "guest_access_log"],
  ["public", "costumer_orders"],
  ["public", "vehicle_signals_latest"],
];

/** The big one: streamed straight into the real table, limited to SIGNAL_DAYS and to the vehicles that were copied. */
const HISTORY_TABLE = ["public", "vehicle_signal_history"];

/** Production tables deliberately not copied: staging keeps its own. A new production table that is in none of these lists stops the run until someone decides. */
const NOT_COPIED_TABLES = new Set(["error_alerts", "costumer_purge_log"]);

/**
 * Production cars that are never mirrored on staging, although their customer
 * is: nobody should be able to operate them from the demo. One that is on
 * staging already is removed by the next refresh, like a car that has left
 * production (mirrorRemovalSteps).
 */
export const NOT_MIRRORED_VEHICLE_IDS = [
  "0ed4a71c-58ee-4127-994c-3559c75d375a", // EW86943, Volvo EX 30 (user decision 2026-12-31)
];

/**
 * Where production's rows are read from, when not straight from the table:
 * the read-only login may not use Supabase's auth schema, so it reads the two
 * auth tables through functions that return them (see
 * supabase/staging_refresh_reader.sql).
 */
const PRODUCTION_SOURCE = {
  "auth.users": "staging_refresh.auth_users()",
  "auth.identities": "staging_refresh.auth_identities()",
};

/** Name of the temporary table that holds a copied table's production rows on staging. */
const srcName = (schema, table) => `src_${schema}_${table}`;

/** Prints one progress line with the time since the start. */
const startedAt = Date.now();
function log(message) {
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1).padStart(6);
  console.log(`[${seconds}s] ${message}`);
}

/** Opens a connection. Supabase's certificate isn't in Node's trust store, so the link is encrypted without verifying the server (the project is checked by name instead, see checkDatabases). */
async function connect(connectionString, label) {
  const client = new pg.Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
    application_name: "fleetii-refresh-staging",
  });
  await client.connect();
  await client.query("set statement_timeout = 0");
  await client.query("set idle_in_transaction_session_timeout = 0");
  log(`connected to ${label}`);
  return client;
}

/** The second line of defence after the connection-string check: asks each database what it is. */
async function checkDatabases(prod, staging) {
  const marker = "select to_regprocedure('public.fleetii_is_staging_database()') is not null as has_marker";
  const stagingMarker = (await staging.query(marker)).rows[0].has_marker;
  if (!stagingMarker) throw new Error("The staging database has no fleetii_is_staging_database(): refusing to write to it");
  const stagingSaysSo = (await staging.query("select public.fleetii_is_staging_database() as ok")).rows[0].ok;
  if (stagingSaysSo !== true) throw new Error("fleetii_is_staging_database() did not return true: refusing to write");
  if ((await prod.query(marker)).rows[0].has_marker) {
    throw new Error("The production connection reaches a database with the staging marker: the secrets look swapped");
  }
  const readOnly = (await prod.query("select current_setting('transaction_read_only') as ro")).rows[0].ro;
  if (readOnly !== "on") throw new Error("The production transaction is not read-only");
  log("databases checked: staging is staging, production is read-only");
}

/** Copyable columns of one table (generated columns left out), in table order, with their types. */
async function columnsOf(client, schema, table) {
  const { rows } = await client.query(
    `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type
       from pg_attribute a
       join pg_class c on c.oid = a.attrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and c.relname = $2
        and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
      order by a.attnum`,
    [schema, table],
  );
  return rows;
}

/**
 * Compares the copied tables' columns in both databases and returns, per
 * table, the column names to copy. Public tables must match exactly: a
 * difference means a migration was applied to only one of them. Supabase's
 * own auth tables may differ a little between projects (auth server
 * versions), so for those the shared columns are copied and the rest is
 * only reported. Also stops on a production table the script doesn't know.
 */
async function checkSchemas(prod, staging) {
  const columns = {};
  const production = {};
  const stagingSide = {};
  for (const [schema, table] of [...COPIED_TABLES, HISTORY_TABLE]) {
    const key = `${schema}.${table}`;
    const prodCols = await columnsOf(prod, schema, table);
    const stagingCols = await columnsOf(staging, schema, table);
    if (schema === "auth") {
      const stagingNames = new Set(stagingCols.map((c) => c.name));
      const prodNames = new Set(prodCols.map((c) => c.name));
      const shared = prodCols.filter((c) => stagingNames.has(c.name)).map((c) => c.name);
      const onlyOneSide = [...prodNames, ...stagingNames].filter((n) => !(prodNames.has(n) && stagingNames.has(n)));
      if (onlyOneSide.length) log(`note: ${key} columns on one side only (not copied): ${onlyOneSide.join(", ")}`);
      columns[key] = shared;
      continue;
    }
    production[key] = prodCols.map((c) => `${c.name} ${c.type}`);
    stagingSide[key] = stagingCols.map((c) => `${c.name} ${c.type}`);
    columns[key] = prodCols.map((c) => c.name);
  }
  const problems = diffColumns(production, stagingSide);
  if (problems.length) {
    throw new Error(
      `The two databases' tables differ. Apply the missing migration to both first:\n  ${problems.join("\n  ")}`,
    );
  }

  const { rows } = await prod.query(
    `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1`,
  );
  const known = new Set([...COPIED_TABLES, HISTORY_TABLE].filter(([s]) => s === "public").map(([, t]) => t));
  const unknown = rows.map((r) => r.name).filter((t) => !known.has(t) && !NOT_COPIED_TABLES.has(t));
  if (unknown.length) {
    throw new Error(
      `Production has tables this script doesn't know: ${unknown.join(", ")}. ` +
        "Add each to COPIED_TABLES or NOT_COPIED_TABLES in scripts/refresh-staging/refresh-staging.mjs.",
    );
  }
  log("schemas checked: the copied tables match");
  return columns;
}

/** Runs a list of [label, sql] statements on staging and returns label -> affected rows. */
async function runSteps(staging, steps) {
  const counts = {};
  for (const [label, sql] of steps) {
    const result = await staging.query(sql);
    counts[label] = result.rowCount ?? 0;
  }
  return counts;
}

/**
 * Removes the previous copy from staging: everything under a customer that
 * isn't a demo customer, and every user the last refresh created (marked
 * staging_copy). Runs with triggers and foreign keys on, so the database
 * itself refuses if something still points at a row being removed (e.g. a
 * demo booking on a copied car), and the auth tables' own cascades
 * (sessions, identities, ...) do their part.
 */
export function previousCopySteps() {
  const inList = (table) => `(select id from ${table})`;
  return [
    // Pause signal writes until this transaction ends: staging-signal-sync
    // (every minute) and 2hire-webhook would otherwise add readings for a
    // car between its history being removed and the car itself, which the
    // foreign key then refuses (first seen on the dry run of 2026-12-22).
    // EXCLUSIVE still lets everyone read; a waiting writer finishes after
    // the commit.
    ["(signal writes paused)", "lock table public.vehicle_signal_history, public.vehicle_signals_latest in exclusive mode"],
    ["(old customers)", "create temp table old_costumers on commit drop as select costumer_id as id from public.costumers where not demo"],
    [
      "(mirrored cars)",
      `create temp table old_mirror_vehicles on commit drop as
         select vehicle_id as id from public.staging_mirrored_vehicles`,
    ],
    // The mirrored cars stay (staging bookings point at them), but their
    // signals are copied from production again, like the copied cars'.
    ["mirrored cars' signal history", `delete from public.vehicle_signal_history where vehicle_id in ${inList("old_mirror_vehicles")}`],
    ["mirrored cars' current signals", `delete from public.vehicle_signals_latest where vehicle_id in ${inList("old_mirror_vehicles")}`],
    [
      "(old departments)",
      `create temp table old_departments on commit drop as
         select department_id as id from public.departments where costumer_id in ${inList("old_costumers")}`,
    ],
    [
      "(old vehicles)",
      `create temp table old_vehicles on commit drop as
         select vehicle_id as id from public.vehicle_profiles
          where costumer_id in ${inList("old_costumers")} or department_id in ${inList("old_departments")}`,
    ],
    [
      "(old users)",
      `create temp table old_users on commit drop as
         select id from auth.users where raw_app_meta_data ->> 'staging_copy' = 'true'
         union
         select user_id from public.user_profiles
          where role <> 'sysadm'
            and (costumer_id in ${inList("old_costumers")} or department_id in ${inList("old_departments")})`,
    ],
    [
      "(old bookings)",
      `create temp table old_bookings on commit drop as
         select booking_id as id from public.bookings
          where department_id in ${inList("old_departments")} or vehicle_id in ${inList("old_vehicles")}
             or user_id in ${inList("old_users")}`,
    ],
    [
      "kept sysadms: scope reset",
      `update public.user_profiles set costumer_id = null, department_id = null, active_department_id = null
        where role = 'sysadm' and user_id not in ${inList("old_users")}
          and (costumer_id in ${inList("old_costumers")} or department_id in ${inList("old_departments")}
               or active_department_id in ${inList("old_departments")})`,
    ],
    [
      "kept users: active department reset",
      `update public.user_profiles set active_department_id = null
        where user_id not in ${inList("old_users")} and active_department_id in ${inList("old_departments")}`,
    ],
    ["guest_access_log", `delete from public.guest_access_log where booking_id in ${inList("old_bookings")}`],
    ["booking_guests", `delete from public.booking_guests where booking_id in ${inList("old_bookings")}`],
    ["bookings", `delete from public.bookings where booking_id in ${inList("old_bookings")}`],
    [
      "costumer_orders",
      `delete from public.costumer_orders
        where costumer_id in ${inList("old_costumers")} or department_id in ${inList("old_departments")}`,
    ],
    ["vehicle_signal_history", `delete from public.vehicle_signal_history where vehicle_id in ${inList("old_vehicles")}`],
    ["vehicle_signals_latest", `delete from public.vehicle_signals_latest where vehicle_id in ${inList("old_vehicles")}`],
    [
      "vehicle_departments",
      `delete from public.vehicle_departments
        where vehicle_id in ${inList("old_vehicles")} or department_id in ${inList("old_departments")}`,
    ],
    [
      "user_departments",
      `delete from public.user_departments
        where user_id in ${inList("old_users")} or department_id in ${inList("old_departments")}`,
    ],
    ["user_settings", `delete from public.user_settings where user_id in ${inList("old_users")}`],
    ["user_profiles", `delete from public.user_profiles where user_id in ${inList("old_users")}`],
    ["auth.users", `delete from auth.users where id in ${inList("old_users")}`],
    ["vehicle_profiles", `delete from public.vehicle_profiles where vehicle_id in ${inList("old_vehicles")}`],
    ["department_settings", `delete from public.department_settings where department_id in ${inList("old_departments")}`],
    ["departments", `delete from public.departments where department_id in ${inList("old_departments")}`],
    ["costumers", `delete from public.costumers where costumer_id in ${inList("old_costumers")}`],
  ];
}

/** Runs previousCopySteps() on staging (see there) and returns the counts. */
async function deletePreviousCopy(staging) {
  const counts = await runSteps(staging, previousCopySteps());
  log(
    `previous copy removed: ${counts.costumers} customers, ${counts["auth.users"]} users, ` +
      `${counts.vehicle_profiles} vehicles, ${counts.vehicle_signal_history} history rows`,
  );
  return counts;
}

/** Streams one SELECT from production into a table on staging via COPY; returns the row count. */
async function streamCopy(prod, staging, selectSql, targetTable, columnNames) {
  const columnList = columnNames.map(quoteIdent).join(", ");
  const source = prod.query(copyTo(`COPY (${selectSql}) TO STDOUT`));
  const target = staging.query(copyFrom(`COPY ${targetTable} (${columnList}) FROM STDIN`));
  await pipeline(source, target);
  return target.rowCount;
}

/** Copies every COPIED_TABLES table from production into its temporary src_* table on staging. */
async function loadSourceTables(prod, staging, columns) {
  const counts = {};
  for (const [schema, table] of COPIED_TABLES) {
    const key = `${schema}.${table}`;
    const src = srcName(schema, table);
    await staging.query(`create temp table ${src} (like ${schema}.${table}) on commit drop`);
    const columnList = columns[key].map(quoteIdent).join(", ");
    const source = PRODUCTION_SOURCE[key] ?? key;
    counts[key] = await streamCopy(prod, staging, `select ${columnList} from ${source}`, src, columns[key]);
  }
  log(`production read: ${Object.entries(counts).map(([t, n]) => `${t} ${n}`).join(", ")}`);
  return counts;
}

/**
 * Filters and scrubs the production rows in the src_* tables, so that what
 * is left can be inserted as is:
 * - A production customer whose id already exists on staging (FLEETii, which
 *   both databases have) is copied as a customer of its own, under a new id
 *   derived from the production id (the same on every refresh) and named
 *   "<name> (kopi fra produktion)", without its CVR (unique, and staging's
 *   demo version has it). Staging's demo customer with that id is left
 *   alone. Since 2026-12-22 (step 5): this is how production FLEETii's real
 *   test cars appear on staging, view-only like every copied car (not a
 *   demo customer, so no 2hire commands) and followed live by
 *   staging-signal-sync. Before, nothing under such a customer was copied.
 * - A production user with the same email as a staging account (the two
 *   sysadms) isn't copied; production rows pointing at them point at the
 *   staging account instead.
 * - Sysadm scope pointers (department_id/costumer_id, see CLAUDE.md) are
 *   cleared, as a login would do.
 * - Rows whose parent was left out are left out too.
 * - Customers: demo=false and no 2hire credentials. Users: no password,
 *   banned, no pending tokens, marked staging_copy (deletePreviousCopy finds
 *   them by that). Drop-in links: token replaced, so a real guest link
 *   doesn't open the staging copy.
 */
export function prepareSteps() {
  const exists = (table, column, value) => `exists (select 1 from ${table} x where x.${column} = ${value})`;
  const keptProfile = (value) =>
    `(${exists("src_public_user_profiles", "user_id", value)} or ${exists("public.user_profiles", "user_id", value)})`;
  return [
    [
      "mirror customers",
      // A new car joins the department with the most mirrored cars; before
      // there are any, the first department by name.
      `create temp table mirror_map on commit drop as
         select c.costumer_id as staging_id, c.mirror_of_costumer_id as prod_id,
                (select d.department_id from public.departments d
                  where d.costumer_id = c.costumer_id
                  order by (select count(*) from public.vehicle_profiles v
                             join public.staging_mirrored_vehicles m on m.vehicle_id = v.vehicle_id
                            where v.department_id = d.department_id) desc, d.name, d.department_id
                  limit 1) as new_car_department_id
           from public.costumers c
          where c.demo and c.mirror_of_costumer_id is not null`,
    ],
    [
      "mirror customers: production's 2hire credentials",
      `insert into public.staging_mirror_credentials (costumer_id, client_id, client_secret)
       select m.staging_id, s.twohire_client_id, s.twohire_client_secret
         from mirror_map m join src_public_costumers s on s.costumer_id = m.prod_id
        where s.twohire_client_id is not null and s.twohire_client_secret is not null
       on conflict (costumer_id) do update set client_id = excluded.client_id, client_secret = excluded.client_secret`,
    ],
    [
      // The cars left out here are not copied as plain cars either: their
      // customer isn't copied, so "vehicles of skipped customers" drops them.
      "mirrored cars",
      `create temp table src_mirror_vehicles on commit drop as
         select v.*, m.staging_id as mirror_costumer_id
           from src_public_vehicle_profiles v join mirror_map m on m.prod_id = v.costumer_id
          where v.vehicle_id <> all(${uuidArrayLiteral(NOT_MIRRORED_VEHICLE_IDS)})`,
    ],
    [
      // A car already in the demo customer keeps its staging department; a
      // new one goes where mirror_map says.
      "(mirrored cars: placed in the demo customer)",
      `update src_mirror_vehicles s
          set costumer_id = s.mirror_costumer_id,
              department_id = coalesce(
                (select p.department_id from public.vehicle_profiles p
                  where p.vehicle_id = s.vehicle_id and p.costumer_id = s.mirror_costumer_id),
                (select m.new_car_department_id from mirror_map m where m.staging_id = s.mirror_costumer_id))`,
    ],
    ["(mirrored cars: out of the plain copy)", "delete from src_public_vehicle_profiles where vehicle_id in (select vehicle_id from src_mirror_vehicles)"],
    [
      // FLEETii exists in both databases (staging's is a demo customer), and a
      // mirrored customer's cars go to its mirror: neither is copied as a
      // customer of its own. Their departments, users, bookings and orders
      // fall away in the steps below. Replaces the view-only
      // "FLEETii (kopi fra produktion)" copy of 2026-12-22 (step 5).
      "production customers not copied (already on staging, or mirrored)",
      `delete from src_public_costumers s
        where ${exists("public.costumers", "costumer_id", "s.costumer_id")}
           or s.costumer_id in (select prod_id from mirror_map)`,
    ],
    [
      "sysadm scope pointers cleared",
      "update src_public_user_profiles set costumer_id = null, department_id = null, active_department_id = null where role = 'sysadm'",
    ],
    [
      "departments of skipped customers",
      `delete from src_public_departments d where not ${exists("src_public_costumers", "costumer_id", "d.costumer_id")}`,
    ],
    [
      "vehicles of skipped customers",
      `delete from src_public_vehicle_profiles v
        where not ${exists("src_public_costumers", "costumer_id", "v.costumer_id")}
           or (v.department_id is not null and not ${exists("src_public_departments", "department_id", "v.department_id")})`,
    ],
    [
      "users with a staging account's email",
      `create temp table user_map on commit drop as
         select s.id as prod_id, k.id as staging_id
           from src_auth_users s join auth.users k on lower(k.email) = lower(s.email)`,
    ],
    [
      "bookings moved to the staging account",
      "update src_public_bookings b set user_id = m.staging_id from user_map m where b.user_id = m.prod_id",
    ],
    [
      "drop-in creators moved to the staging account",
      "update src_public_booking_guests g set created_by = m.staging_id from user_map m where g.created_by = m.prod_id",
    ],
    ["(mapped users' grants)", "delete from src_public_user_departments where user_id in (select prod_id from user_map)"],
    ["(mapped users' settings)", "delete from src_public_user_settings where user_id in (select prod_id from user_map)"],
    ["(mapped users' profiles)", "delete from src_public_user_profiles where user_id in (select prod_id from user_map)"],
    ["(mapped users' identities)", "delete from src_auth_identities where user_id in (select prod_id from user_map)"],
    ["(mapped users)", "delete from src_auth_users where id in (select prod_id from user_map)"],
    [
      "users of skipped customers",
      `delete from src_public_user_profiles p
        where p.role <> 'sysadm'
          and ((p.costumer_id is not null and not ${exists("src_public_costumers", "costumer_id", "p.costumer_id")})
               or (p.department_id is not null and not ${exists("src_public_departments", "department_id", "p.department_id")}))`,
    ],
    [
      "active departments reset",
      `update src_public_user_profiles p set active_department_id = null
        where p.active_department_id is not null
          and not ${exists("src_public_departments", "department_id", "p.active_department_id")}`,
    ],
    [
      "logins without a copied profile",
      `delete from src_auth_users u where not ${exists("src_public_user_profiles", "user_id", "u.id")}`,
    ],
    ["(identities without a login)", `delete from src_auth_identities i where not ${exists("src_auth_users", "id", "i.user_id")}`],
    [
      "department settings of skipped departments",
      `delete from src_public_department_settings s where not ${exists("src_public_departments", "department_id", "s.department_id")}`,
    ],
    [
      "department grants left out",
      `delete from src_public_user_departments g
        where not ${exists("src_public_user_profiles", "user_id", "g.user_id")}
           or not ${exists("src_public_departments", "department_id", "g.department_id")}`,
    ],
    [
      "user settings left out",
      `delete from src_public_user_settings s where not ${exists("src_public_user_profiles", "user_id", "s.user_id")}`,
    ],
    [
      "vehicle grants left out",
      `delete from src_public_vehicle_departments v
        where not ${exists("src_public_vehicle_profiles", "vehicle_id", "v.vehicle_id")}
           or not ${exists("src_public_departments", "department_id", "v.department_id")}`,
    ],
    [
      "bookings left out",
      `delete from src_public_bookings b
        where (b.department_id is not null and not ${exists("src_public_departments", "department_id", "b.department_id")})
           or (b.vehicle_id is not null and not ${exists("src_public_vehicle_profiles", "vehicle_id", "b.vehicle_id")})
           or (b.user_id is not null and not ${keptProfile("b.user_id")})`,
    ],
    ["drop-in guests left out", `delete from src_public_booking_guests g where not ${exists("src_public_bookings", "booking_id", "g.booking_id")}`],
    [
      "(drop-in creators not copied)",
      `update src_public_booking_guests g set created_by = null where g.created_by is not null and not ${keptProfile("g.created_by")}`,
    ],
    ["guest log left out", `delete from src_public_guest_access_log l where not ${exists("src_public_bookings", "booking_id", "l.booking_id")}`],
    [
      "orders left out",
      `delete from src_public_costumer_orders o
        where (o.costumer_id is not null and not ${exists("src_public_costumers", "costumer_id", "o.costumer_id")})
           or (o.department_id is not null and not ${exists("src_public_departments", "department_id", "o.department_id")})`,
    ],
    [
      "current signals left out",
      `delete from src_public_vehicle_signals_latest s
        where not ${exists("src_public_vehicle_profiles", "vehicle_id", "s.vehicle_id")}
          and not ${exists("src_mirror_vehicles", "vehicle_id", "s.vehicle_id")}`,
    ],
    [
      "customers scrubbed (demo=false, no mirror, no 2hire credentials)",
      "update src_public_costumers set demo = false, mirror_of_costumer_id = null, twohire_client_id = null, twohire_client_secret = null",
    ],
    [
      "users locked out (no password, banned)",
      `update src_auth_users set
         encrypted_password = '', banned_until = '2999-12-31 00:00:00+00',
         confirmation_token = '', recovery_token = '', email_change_token_new = '',
         email_change_token_current = '', reauthentication_token = '', phone_change_token = '',
         raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"staging_copy": true}'::jsonb`,
    ],
    [
      "drop-in links disabled",
      "update src_public_booking_guests set token_hash = 'staging-copy-' || gen_random_uuid() where token_hash is not null",
    ],
  ];
}

/**
 * Removes the cars that have left a mirrored production customer from its
 * staging mirror (mirrored cars only: the demo customer's own test cars are
 * never touched), with their staging bookings (and drop-in rows) and
 * department grants; their signals are already gone (previousCopySteps).
 * Runs after prepareSteps, with foreign keys on.
 */
export function mirrorRemovalSteps() {
  const gone = `(select v.vehicle_id from public.vehicle_profiles v
                  join public.staging_mirrored_vehicles mv on mv.vehicle_id = v.vehicle_id
                  join mirror_map m on m.staging_id = v.costumer_id
                 where not exists (select 1 from src_mirror_vehicles s where s.vehicle_id = v.vehicle_id))`;
  return [
    ["(mirrored cars gone from production)", `create temp table mirror_gone on commit drop as select vehicle_id as id from ${gone} x`],
    ["(their guest log)", "delete from public.guest_access_log where booking_id in (select booking_id from public.bookings where vehicle_id in (select id from mirror_gone))"],
    ["(their drop-in guests)", "delete from public.booking_guests where booking_id in (select booking_id from public.bookings where vehicle_id in (select id from mirror_gone))"],
    ["(their bookings)", "delete from public.bookings where vehicle_id in (select id from mirror_gone)"],
    ["(their department grants)", "delete from public.vehicle_departments where vehicle_id in (select id from mirror_gone)"],
    ["mirrored cars removed (gone from production)", "delete from public.vehicle_profiles where vehicle_id in (select id from mirror_gone)"],
  ];
}

/** Marks the cars that were just upserted as mirrored (see upsertMirroredVehicles). */
export const MARK_MIRRORED_SQL =
  "insert into public.staging_mirrored_vehicles (vehicle_id) select vehicle_id from src_mirror_vehicles on conflict (vehicle_id) do nothing";

/**
 * Inserts or updates the mirrored cars in their demo customers (see
 * prepareSteps); production's car details win, the staging placement was set
 * there. Then makes sure each car is linked to that department in
 * vehicle_departments: production's links point at the production
 * customer's departments and are left out, and the app's vehicle lists
 * (VehicleContext) read the links, not vehicle_profiles.department_id, so
 * without this the cars were counted but never listed (2026-12-28). Links
 * staging already has are kept. Last, the cars are marked as mirrored
 * (staging_mirrored_vehicles). Triggers are off at this point (see main).
 */
async function upsertMirroredVehicles(staging, columns) {
  const names = columns["public.vehicle_profiles"];
  const columnList = names.map(quoteIdent).join(", ");
  const updates = names.filter((n) => n !== "vehicle_id").map((n) => `${quoteIdent(n)} = excluded.${quoteIdent(n)}`).join(", ");
  const result = await staging.query(
    `insert into public.vehicle_profiles (${columnList}) select ${columnList} from src_mirror_vehicles
     on conflict (vehicle_id) do update set ${updates}`,
  );
  log(`mirrored cars upserted: ${result.rowCount ?? 0}`);
  const links = await staging.query(
    `insert into public.vehicle_departments (vehicle_id, department_id)
     select vehicle_id, department_id from src_mirror_vehicles where department_id is not null
     on conflict (vehicle_id, department_id) do nothing`,
  );
  log(`mirrored cars linked to their department: ${links.rowCount ?? 0} new`);
  await staging.query(MARK_MIRRORED_SQL);
  return result.rowCount ?? 0;
}

/** Runs prepareSteps() on staging (see there) and prints what each step did. */
async function prepareSourceRows(staging) {
  const counts = { ...(await runSteps(staging, prepareSteps())), ...(await runSteps(staging, mirrorRemovalSteps())) };
  for (const [label, count] of Object.entries(counts)) {
    if (!label.startsWith("(")) log(`  ${label}: ${count}`);
  }
  return counts;
}

/** Column lists of a table's primary key and unique constraints. */
async function uniqueKeysOf(staging, qualifiedTable) {
  const { rows } = await staging.query(
    `select con.conname as name,
            array(select a.attname from unnest(con.conkey) with ordinality k(attnum, ord)
                    join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
                   order by k.ord)::text[] as columns
       from pg_constraint con
      where con.conrelid = $1::regclass and con.contype in ('p', 'u')`,
    [qualifiedTable],
  );
  return rows;
}

/**
 * Stops before inserting if a production row would clash with a staging row
 * on a primary key or unique constraint (e.g. a demo customer with the same
 * CVR as a real one), naming the table and constraint, not the values.
 */
async function checkNoOverlap(staging) {
  const clashes = [];
  for (const [schema, table] of COPIED_TABLES) {
    const qualified = `${schema}.${table}`;
    for (const key of await uniqueKeysOf(staging, qualified)) {
      const cols = key.columns.map(quoteIdent);
      const match = cols.map((c) => `t.${c} = s.${c}`).join(" and ");
      const { rows } = await staging.query(
        `select count(*)::int as n from ${srcName(schema, table)} s where exists (select 1 from ${qualified} t where ${match})`,
      );
      if (rows[0].n > 0) clashes.push(`${qualified} (${key.name}): ${rows[0].n}`);
    }
  }
  if (clashes.length) {
    throw new Error(`Production rows clash with staging rows:\n  ${clashes.join("\n  ")}`);
  }
  log("no clashes between production and staging rows");
}

/** Inserts the prepared src_* rows into the real tables, parents first. Triggers are off at this point (see main). */
async function insertSourceRows(staging, columns) {
  const counts = {};
  for (const [schema, table] of COPIED_TABLES) {
    const key = `${schema}.${table}`;
    const columnList = columns[key].map(quoteIdent).join(", ");
    const result = await staging.query(
      `insert into ${key} (${columnList}) select ${columnList} from ${srcName(schema, table)}`,
    );
    counts[key] = result.rowCount ?? 0;
  }
  log(`inserted: ${Object.entries(counts).map(([t, n]) => `${t} ${n}`).join(", ")}`);
  return counts;
}

/** Streams the last `days` days of signal history for the copied and mirrored vehicles straight into staging. */
async function copyHistory(prod, staging, columns, days) {
  const { rows } = await staging.query(
    "select vehicle_id from src_public_vehicle_profiles union select vehicle_id from src_mirror_vehicles",
  );
  const vehicleIds = rows.map((r) => r.vehicle_id);
  if (vehicleIds.length === 0) return 0;
  const key = HISTORY_TABLE.join(".");
  const columnList = columns[key].map(quoteIdent).join(", ");
  const select =
    `select ${columnList} from ${key}` +
    ` where signal_timestamp >= now() - interval '${days} days'` +
    ` and vehicle_id = any(${uuidArrayLiteral(vehicleIds)})`;
  log(`copying ${days} days of signal history for ${vehicleIds.length} vehicles...`);
  const count = await streamCopy(prod, staging, select, key, columns[key]);
  log(`signal history copied: ${count} rows`);
  return count;
}

/**
 * Refreshes the planner statistics of the copied public tables after the load.
 * Without it the planner still sees the table sizes from before the refresh
 * (a million new history rows look like none), and the foreign-key check
 * below picked a slow plan: about 3 minutes on a real run against seconds in
 * a dry run. ANALYZE may run inside the transaction and counts its own new
 * rows; in a dry run the new statistics roll back with everything else.
 * The auth tables are left out: they belong to Supabase's auth role.
 */
async function analyzeCopiedTables(staging) {
  const tables = [...COPIED_TABLES, HISTORY_TABLE].filter(([schema]) => schema === "public");
  await staging.query(`analyze ${tables.map(([schema, table]) => `${schema}.${quoteIdent(table)}`).join(", ")}`);
  log(`statistics refreshed: ${tables.length} tables`);
}

/**
 * Checks every foreign key of the public tables (and auth.identities ->
 * auth.users) after the load. The inserts ran with triggers off, which also
 * switches off foreign-key checks, so this is where a row pointing at nothing
 * would be caught; any such row stops the run (and rolls back).
 */
async function checkForeignKeys(staging) {
  const { rows } = await staging.query(
    `select con.conname as name, con.conrelid::regclass::text as child, con.confrelid::regclass::text as parent,
            array(select a.attname from unnest(con.conkey) with ordinality k(attnum, ord)
                    join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum order by k.ord)::text[] as child_cols,
            array(select a.attname from unnest(con.confkey) with ordinality k(attnum, ord)
                    join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum order by k.ord)::text[] as parent_cols
       from pg_constraint con
      where con.contype = 'f'
        and (con.connamespace = 'public'::regnamespace or con.conrelid = 'auth.identities'::regclass)`,
  );
  const broken = [];
  for (const fk of rows) {
    const notNull = fk.child_cols.map((c) => `c.${quoteIdent(c)} is not null`).join(" and ");
    const match = fk.child_cols.map((c, i) => `p.${quoteIdent(fk.parent_cols[i])} = c.${quoteIdent(c)}`).join(" and ");
    const { rows: result } = await staging.query(
      `select count(*)::int as n from ${fk.child} c where ${notNull} and not exists (select 1 from ${fk.parent} p where ${match})`,
    );
    if (result[0].n > 0) broken.push(`${fk.child} (${fk.name}): ${result[0].n}`);
  }
  if (broken.length) throw new Error(`Rows point at nothing after the load:\n  ${broken.join("\n  ")}`);
  log(`foreign keys checked: ${rows.length}, all intact`);
}

/** Writes a short markdown report to the GitHub Actions run page, when running there. */
function writeSummary({ dryRun, signalDays, deleted, read, inserted }) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  const tables = Object.keys(inserted);
  const lines = [
    `## Staging refresh ${dryRun ? "(dry run: rolled back, nothing changed)" : "(committed)"}`,
    "",
    `Signal history: last ${signalDays} days.`,
    "",
    "| Table | Removed (previous copy) | Read from production | Inserted |",
    "|---|---:|---:|---:|",
    ...tables.map((t) => {
      const short = t.replace(/^public\./, "");
      return `| ${t} | ${deleted[short] ?? deleted[t] ?? "–"} | ${read[t] ?? "–"} | ${inserted[t]} |`;
    }),
  ];
  appendFileSync(file, `${lines.join("\n")}\n`);
}

/** Staging's own number of history days (staging_signal_days(), supabase/staging_signal_retention.sql); 7 if that function isn't there yet. */
async function stagingSignalDays(staging) {
  const { rows } = await staging.query("select to_regprocedure('public.staging_signal_days()') is not null as has_setting");
  if (!rows[0].has_setting) return 7;
  return (await staging.query("select public.staging_signal_days() as days")).rows[0].days;
}

/** The whole refresh; see the file comment. */
async function main() {
  const prodUrl = checkConnectionTarget(process.env.PROD_DATABASE_URL, PRODUCTION_REF, STAGING_REF, "PROD_DATABASE_URL");
  const stagingUrl = checkConnectionTarget(process.env.STAGING_DATABASE_URL, STAGING_REF, PRODUCTION_REF, "STAGING_DATABASE_URL");
  const requestedDays = parseSignalDays(process.env.SIGNAL_DAYS);
  const dryRun = parseDryRun(process.env.DRY_RUN);
  log(`staging refresh: ${dryRun ? "DRY RUN (rolled back at the end)" : "REAL RUN"}`);

  const prod = await connect(prodUrl, "production");
  const staging = await connect(stagingUrl, "staging");
  let stagingTransaction = false;
  try {
    await prod.query("begin isolation level repeatable read read only");
    await checkDatabases(prod, staging);
    const signalDays = requestedDays ?? (await stagingSignalDays(staging));
    log(`signal history: ${signalDays} days${requestedDays ? " (set for this run)" : " (staging's signal_days setting)"}`);
    const columns = await checkSchemas(prod, staging);

    await staging.query("begin");
    stagingTransaction = true;
    const deleted = await deletePreviousCopy(staging);
    const read = await loadSourceTables(prod, staging, columns);
    await prepareSourceRows(staging);
    await checkNoOverlap(staging);

    // Triggers off for the inserts: otherwise inserting a login creates a
    // second profile (handle_new_user) and inserting a department adds
    // default settings next to the copied ones. Allowed for postgres on
    // Supabase via SET (LOCAL: ends with the transaction).
    await staging.query("set local session_replication_role = replica");
    const inserted = await insertSourceRows(staging, columns);
    inserted["mirrored cars"] = await upsertMirroredVehicles(staging, columns);
    inserted[HISTORY_TABLE.join(".")] = await copyHistory(prod, staging, columns, signalDays);
    await staging.query("set local session_replication_role = origin");
    await analyzeCopiedTables(staging);
    await checkForeignKeys(staging);

    if (dryRun) {
      await staging.query("rollback");
      log("dry run finished: rolled back, staging unchanged");
    } else {
      await staging.query("commit");
      log("committed: staging now holds the production copy");
    }
    stagingTransaction = false;
    writeSummary({ dryRun, signalDays, deleted, read, inserted });
  } finally {
    if (stagingTransaction) await staging.query("rollback").catch(() => {});
    await prod.query("rollback").catch(() => {});
    await prod.end().catch(() => {});
    await staging.end().catch(() => {});
  }
}

// Runs only when executed directly (node refresh-staging.mjs), not when a
// test or a check imports the step lists above.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    // Only the message: a Postgres error's `detail` can quote row values.
    console.error(`Staging refresh failed, staging unchanged: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
