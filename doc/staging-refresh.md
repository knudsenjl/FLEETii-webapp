# Refreshing staging from production

Staging (dev.fleetii.dk) is a copy of production (app.fleetii.dk), refreshed
on demand, plus **demo customers** kept only on staging. Since 2026-12-29
there is one, Demo Fleet A/S, which also holds the cars, users and bookings of
the former Alpha, Beta and Delta Group, as departments. This page explains what a
refresh does, how to run one, and the one-time setup. Added 2026-12-22.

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

Everything on staging happens in one database transaction. While it runs,
new signal readings on staging wait (the live sync and the demo cars'
webhook), and are stored right after it commits:

1. **Removes the previous copy**: every customer that isn't a demo customer
   (with its departments, users, vehicles, bookings, orders and signals), and
   every login the last refresh created.
2. **Reads production** in one read-only snapshot: customers, departments,
   settings, users and their logins, vehicles, bookings, drop-in guests,
   orders, current signals, and the last N days of signal history (the
   history table is too large to copy whole). N is the workflow's
   **signal_days** field, or, left blank, staging's own setting (see
   "How much signal history staging keeps" below; 7 days since 2026-12-28).
3. **Leaves out and cleans up** before inserting:
   - A production customer whose id already exists on staging isn't copied;
     staging's version stays as it is. (None since 2026-12-29, when staging's
     empty FLEETii was deleted. Production's FLEETii still isn't copied,
     because Demo Fleet A/S mirrors it, see below.)
   - **Mirror customers** (live demo customer, 2026-12-28): a demo customer
     whose `mirror_of_costumer_id` names a production customer gets that
     customer's cars, with the same vehicle ids. Which cars are mirrored is
     kept per car since 2026-12-29 (staging-only table
     `staging_mirrored_vehicles`), with production's 2hire login in
     `staging_mirror_credentials`
     ([SQL](../supabase/staging_mirrored_vehicles.sql)). The demo customer
     can therefore also hold cars from 2hire's test system: the refresh
     never touches those, and they use the customer's own (test) 2hire login. The production customer itself isn't copied. The demo
     customer keeps its own departments, users, bookings and settings:
     a car already there keeps its department, a new car goes into the
     department with the most mirrored cars, and a mirrored car that has left
     production is removed together with its staging bookings. Car details
     (plate, model …) always come from production, so change them there.
     Cars listed in `NOT_MIRRORED_VEHICLE_IDS` in the script are never
     mirrored (EW86943 since 2026-12-31).
     Commands and reads for the mirrored cars go to 2hire's **production**
     host; removing them in 2hire and drop-in guest links are refused on
     staging, and so are registering cars, board profiles and webhook
     subscriptions if the customer's own 2hire login is production's
     (`_shared/twoHireCredentials.ts`). This replaced the view-only
     "FLEETii (kopi fra produktion)" copy of 2026-12-22.
   - A production login with the same email as a staging login (the
     sysadms) isn't copied. Bookings etc. that point at it point at the
     staging login instead.
   - Copied customers: `demo = false`, no mirror and no 2hire credentials,
     so staging can never send a command to a real customer's car (the
     mirror customers' sales cars are the one deliberate exception).
   - Copied logins: no password and banned, so nobody can sign in as a real
     user on staging, not even with "Skift adgangskode". You sign in with
     the demo users and the sysadm accounts.
   - Copied drop-in links: their token is replaced, so a real guest's link
     doesn't open the staging copy.
   - Sysadm "Data Filter" pointers are cleared, as a login would do.
4. **Inserts** the copy, refreshes the planner statistics of the copied tables
   (so the next check is fast), and checks that every foreign key still holds.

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

## Live signals for the copied cars

Staging's own 2hire subscription covers only the demo customers' cars
(2hire's test system). The cars copied from production follow production's
signals through
[netlify/functions/staging-signal-sync.mts](../netlify/functions/staging-signal-sync.mts),
a scheduled function on staging. Added 2026-12-22.

- **Every minute** it reads production's last 30 minutes of signal history
  and current state for the cars that come from production (vehicles of
  non-demo customers, and the mirrored cars),
  adds what staging is missing, and applies newer current state through
  `upsert_vehicle_signal_if_newer`, so staging ends up with what production
  applied. Positions and trips also go to the live map, as on production.
- **Delay:** up to about a minute, so a moving car jumps rather than glides.
  The 30-minute overlap makes a missed run harmless.
- **Production is only read**, through its own read-only login
  `staging_signal_reader`, which can read the two signal tables and nothing
  else. Production never waits for or depends on staging.
- **On production** the same function is deployed (one codebase) but
  returns at once, because it only acts against the staging database.
- **Off switch:** remove `PROD_SIGNALS_DATABASE_URL` from the staging site.

### Setup for live signals

1. **Supabase website, PRODUCTION project:** run
   [supabase/staging_signal_reader.sql](../supabase/staging_signal_reader.sql)
   in the SQL Editor, with your own letters-and-digits password in place of
   `CHANGE_ME`. Don't save the query.
2. **Netlify, the STAGING site** (dev.fleetii.dk): Site configuration →
   Environment variables → add `PROD_SIGNALS_DATABASE_URL`, marked secret,
   with the value
   `postgresql://staging_signal_reader.adjnqjziyblusrruqigt:PASSWORD@HOST:5432/postgres`,
   where `HOST` is production's **Connect → Session pooler** host. Don't add
   it to the production site.
3. Redeploy staging. The first run after a password change fails once (the
   pooler still holds the old password); the next runs work.

While a refresh runs, it locks the signal tables. The sync then skips each
minute quietly (`staging_signal_writes_paused()`) and catches up on the
first run after the refresh, so a refresh no longer sends error alerts
from staging-signal-sync (since 2026-12-28).

## Live forward for the mirror customers' cars

The per-minute pull lags up to a minute. For the mirror customers' cars,
production's 2hire webhook also passes each reading on the moment it is
stored (`_shared/signalForward.ts`), to
`staging-signal-forward` on staging, which stores it and moves the map at
once. The pull stays as the safety net.

- On the **production** site: `STAGING_FORWARD_COSTUMER_IDS` (production
  FLEETii's costumer id), `STAGING_FORWARD_URL`
  (`https://dev.fleetii.dk/.netlify/functions/staging-signal-forward`) and
  `STAGING_FORWARD_SECRET` (at least 32 characters).
- On the **staging** site: `STAGING_FORWARD_SECRET`, the same value.
- Unset on production = nothing is forwarded. A staging outage never
  changes production's answer to 2hire; it is only logged.
- Staging accepts only signed requests at most 5 minutes old, and only for
  mirrored cars.

## How much signal history staging keeps

Since 2026-12-28 staging keeps only the last **7 days** of signal history
for the cars that come from production (copied and mirrored cars). The
demo customers' own history (2hire's test system) is never removed.

- The number lives in the staging-only table `staging_settings`, row
  `signal_days` ([supabase/staging_signal_retention.sql](../supabase/staging_signal_retention.sql)).
  Change it in the staging project's SQL Editor:
  `update public.staging_settings set value_int = 14, updated_at = now() where name = 'signal_days';`
- The live sync removes older rows after each run, up to 5,000 a minute
  (`prune_staging_signal_history`), so the table stays at about N days.
- A refresh copies N days unless its **signal_days** field says otherwise.
  Raising N brings back older days only at the next refresh.
- About 50,000 rows a day for all copied cars; 7 days is about 340,000 rows.

## Later steps (not built yet)

Virtual vehicles (parked).
