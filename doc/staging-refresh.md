# Refreshing staging from production

Staging (dev.fleetii.dk) is a copy of production (app.fleetii.dk), refreshed
on demand, plus a few **demo customers** that exist only on staging (Alpha
Group, Beta Group, Delta Group, FLEETii). This page explains what a refresh
does, how to run one, and the one-time setup. Added 2026-12-22.

The code: [scripts/refresh-staging/](../scripts/refresh-staging/) and the
GitHub Action [.github/workflows/refresh-staging.yml](../.github/workflows/refresh-staging.yml).

## Running a refresh

1. Apply any pending migration to **both** databases first. The refresh
   stops if the tables differ.
2. GitHub → the repo → **Actions** → **Refresh staging from production** →
   **Run workflow**.
3. Leave **Dry run** checked the first time. The run does everything, then
   rolls back. The run page shows a table of what it would remove, read and
   insert.
4. If that looks right, run it again with **Dry run** unchecked.

A run takes a few minutes, mostly for the signal history. While it runs,
staging keeps working on the old data; the switch happens at the end in one
commit. If anything fails, nothing on staging has changed.

## What a refresh does

Everything on staging happens in one database transaction:

1. **Removes the previous copy**: every customer that isn't a demo customer
   (with its departments, users, vehicles, bookings, orders and signals), and
   every login the last refresh created.
2. **Reads production** in one read-only snapshot: customers, departments,
   settings, users and their logins, vehicles, bookings, drop-in guests,
   orders, current signals, and the last 30 days of signal history (the
   history table is too large to copy whole).
3. **Leaves out and cleans up** before inserting:
   - A production customer that already exists on staging (FLEETii is in
     both) keeps staging's demo version. Nothing under production's FLEETii
     is copied.
   - A production login with the same email as a staging login (the
     sysadms) isn't copied. Bookings etc. that point at it point at the
     staging login instead.
   - Copied customers: `demo = false` and no 2hire credentials, so staging
     can never send a command to a real customer's car.
   - Copied logins: no password and banned, so nobody can sign in as a real
     user on staging, not even with "Skift adgangskode". You sign in with
     the demo users and the sysadm accounts.
   - Copied drop-in links: their token is replaced, so a real guest's link
     doesn't open the staging copy.
   - Sysadm "Data Filter" pointers are cleared, as a login would do.
4. **Inserts** the copy and checks that every foreign key still holds.

Not copied: `error_alerts` and `costumer_purge_log` (staging keeps its own),
and anything outside the database (Netlify settings, 2hire). Personal data
is copied as-is: staging's mail allow list
(`STAGING_MAIL_ALLOWLIST`/`STAGING_MAIL_CATCHALL`) keeps mail from reaching
real customers.

### Safety checks

- Both connection strings must name the right Supabase project, so swapped
  secrets are refused before anything connects.
- Staging must answer true to `fleetii_is_staging_database()`, and
  production must not have that function.
- Production is read through `staging_refresh_reader`, which can only
  `SELECT`, inside a read-only transaction. Supabase's `auth` schema can't
  be granted to it, so it reads the two login tables through two read-only
  functions in the schema `staging_refresh`, which only it may call.
- The run stops if production has a table the script doesn't know.
  Decide whether it should be copied, then add it to `COPIED_TABLES` or
  `NOT_COPIED_TABLES` in the script (and grant it in
  `supabase/staging_refresh_reader.sql`).
- The log and the run summary show only counts and table names.

## One-time setup

1. **Production read-only login.** In the production project's SQL Editor,
   run [supabase/staging_refresh_reader.sql](../supabase/staging_refresh_reader.sql)
   with your own password in place of `CHANGE_ME`. Don't save the query
   with the password in it.
2. **Connection strings.** In each project: **Connect** → **Session
   pooler** (not "Direct connection": GitHub's runners can't reach it).
   - Production: replace the user name's `postgres` part with
     `staging_refresh_reader`, so it reads
     `staging_refresh_reader.adjnqjziyblusrruqigt`, and use the password
     from step 1.
   - Staging: as shown (`postgres.owbbihnbocuczbdogzxv`), with the staging
     database password. Database settings → Reset database password if you
     don't have it; nothing in the app uses that password.
3. **GitHub secrets.** Repo → Settings → Secrets and variables → Actions →
   New repository secret:
   - `PROD_DATABASE_URL`: the production string from step 2.
   - `STAGING_DATABASE_URL`: the staging string from step 2.

## Later steps (not built yet)

Live signals for the copied cars (forwarding production's 2hire webhooks to
staging), a demo customer with real 2hire test cars, and virtual vehicles.
