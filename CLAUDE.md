# FLEETii webapp — agent notes

Danish-language fleet/vehicle-reservation admin tool. The domain terms below appear verbatim throughout the UI and code comments — not translated, and not typos.


## Domain glossary
**Afdeling** department · **Anvendelse** reservation's purpose/usage · **Bruger** user · **Reservation** booking (same thing) · **Slut** end (of a booking) · **Årgang** model year · **Nummerplade** number plate · **Kilometerstand** mileage/odometer · **Drivmiddel** propellant/fuel type (`vehicle_profiles.drivmiddel`/`costumer_orders.drivmiddel` — one of Benzin, Diesel, El, Hybrid, Hybrid/Benzin, Hybrid/Diesel, Brint) · **Drivmiddelniveau** fuel/battery level (0–100%, from 2hire telemetry — a different concept from Drivmiddel, don't conflate them) · **Ledig** available/free · **Låst / Lås op** locked / unlock · **Fortryd** cancel/undo · **Bekræft** confirm.

## Gotchas — look wrong, aren't

## 2hire integration

## Environments
Two real deployments, both starting from this one codebase:

Gotchas from setting this split up (2026-08-09), worth knowing before touching either environment's database directly:

## Environments — production promotion
Promoting `main` → `production` requires two separate, explicit requests from the user — never chain them automatically, even when a change looks trivial or CI is green:
1. The user asks to promote/release — only then open the PR.
2. CI passes — report it and STOP. Merge only after the user separately confirms.

Routine commits/pushes to `main` need no mention of `production` at all — most `main` work is just iterative testing on `dev.fleetii.dk`.

**Mechanics of the promotion PR itself** (confirmed against #44/#45, both merged): `gh pr create --base production --head main --title "Promote main to production"` — that exact title is the established convention, reused verbatim each time rather than describing the contents. Merge with `gh pr merge <number> --merge` (a real merge commit, not squash/rebase — confirmed by checking a prior promotion merge commit's parent count: 2 parents). No need to re-derive this from `gh pr list --base production` each time.

**Version number (since 2026-09-27):** the app's version is `MAJOR.PR`, shown on /about.
- `MAJOR` is the first number of `package.json`'s `"version"`. Change it only when the user decides on a new major version (2.0).
- `PR` is the newest merged GitHub PR in the build's history. `vite.config.ts` reads it from the "Merge pull request #N" commit subjects at build time; see `src/lib/versionNumber.ts`.
- So staging shows the last PR merged into `main`, and production shows its promotion PR.
- It's fully automatic: there is no version bump or release step when promoting.

## UI rules (since 2026-12-19)
Read these before changing any screen. Older screens don't all follow them yet; fix them when you touch them, or when asked.
- **No hover, ever.** The app is used on iPhone. Extra information opens on tap (`FieldInfoButton` / `InlinePopup`) and closes on a second tap on the icon, a tap outside, or Escape. No `title` attributes or hover-only tooltips. Only one pop-up open at a time.
- **Every page passes its screen name to the header:** `<PageHeader title="…">`. Use the full header, not `compact`, so the Bruger/Afdeling line is always visible.
- **Destructive actions confirm first** with `ConfirmDialog` (Slet, Annuller, Tilbagekald link …). Non-destructive actions don't.
- **Lock state is unknown** (the car can be locked/unlocked outside the app). Lås and Lås op are always two identical buttons; never show a "Låst"/"Låst op" status.
- **Reference phone: 393 × 790 px** (iPhone 16 as a home-screen app). Action screens must fit without the page scrolling; long lists scroll inside their own card. In a window of 480 px or wider the phone layout is drawn in a frame of exactly that size (see `PageShell.tsx`). Wide format (the header's wide-format button, also from 480 px) uses the whole window.
- **Touch targets at least 44×44 px.** Primary actions sit at the bottom, within thumb reach. A smaller drawn control gets `tap-target-44`; keep 12 px to the next control.
- **Red (#b91c1c) only for problems** (vehicle offline, startspærre without data, errors); otherwise neutral grey or accent teal.
- **Show data age when it may be stale:** "kl. HH:MM" (the vehicle's last report) when the vehicle is offline, and always for administrators. Danish time via `src/lib/time.ts`.
- **Use the existing components** (`src/components/`: SheetPanel, TileCard/StackedField, ListCard, ActionCard, DetailRow, Button `pill`, ConfirmDialog, Modal …); never hand-build a control that already exists.
- **Design specs for redesigned screens** live in `doc/` (e.g. `doc/reservationsdetaljer.md`).

## Working conventions

**New tables need explicit grants (since 2026-10-30).** Supabase no longer auto-grants Data API access to tables created in `public`. Without a grant, supabase-js/PostgREST return "permission denied" (see also the missing-grants-after-rename lesson). Every SQL file that creates a table must grant in that same file, and only what is needed:
- `grant select, insert, update, delete on public.<t> to service_role;` is always needed (Netlify Functions use it).
- `authenticated` gets only the privileges the client really uses, with RLS enabled and policies written. Column-level grants are fine (see `bookings_drop_in_guests.sql`).
- `anon` gets nothing unless there is a deliberate reason. Don't copy Supabase's generic example, which grants `select` to `anon`.
- Apply the same SQL to both staging and production, then diff `information_schema.role_table_grants` between them.
Renaming or recreating (drop + create) an existing table counts as a new table.

**Error alerts to support (since 2026-12-05).** Internal errors are emailed to `SUPPORT_ALERT_EMAIL` (Netlify env var per site; unset = only logged), at most one email per error type per hour (`public.error_alerts`, `supabase/error_alerts.sql`). See `netlify/functions/_shared/errorReport.ts`.
- Every new Netlify Function ends with `export default withErrorReporting("<file name>", functionHandler);`. Throws and 5xx answers are then reported; 4xx are not. So return 5xx only for real server faults, never for user mistakes.
- `sendMail` reports its own failures. `sendMailUnreported` is only for errorReport.ts itself.
- Browser-side failures that never reach our server go through `reportClientError` (`src/lib/reportClientError.ts`). Never put passwords, tokens or full email addresses in its context.
- Alerts use the same SMTP as all other mail, so an SMTP outage can't alert about itself (accepted by the user). Check the Netlify function logs for those.

**Time handling: all times are UTC; Danish time only at the edges.** Every timestamp inside the app and in the database is a real UTC instant: an ISO string with `Z`/an offset, or epoch ms. Compare times as instants (`toUtcMs`/`Date.now()`), never as text. Danish time (Europe/Copenhagen) is used in exactly three places, always through `src/lib/time.ts`:
- **Showing a time to the user:** `utcToDanishParts`, `formatDanishDateTime`, `splitIsoDateTime`.
- **Reading a time the user typed:** `danishLocalToUtcIso`/`danishPartsToUtcMs`. Typed times are always Danish, even if the browser is set to another timezone.
- **Deciding which calendar day something is on:** `danishDayKey`.

Never use `Date`'s local getters (`getHours`, `getDate`, …), `toLocaleString` without a `timeZone`, or build an ISO string from typed parts by hand. All of these silently depend on the runtime's timezone, and Netlify Functions run in UTC. Until 2026-09-24, bookings stored the typed Danish wall-clock time labelled as UTC; every row has since been converted (see `supabase/applied/bookings_*legacy_wallclock*.sql` for how).

**Department selection (since 2026-12-27, replaces the Data Filter):**
- `user_profiles.department_id` is the user's fixed **Hjemmeafdeling**; `user_departments` adds granted departments. Only create-user/update-user/bulk import change them.
- Each page picks its department itself (`src/lib/pageScope.ts`, kept in the history entry, never saved). It starts on the Hjemmeafdeling (sysadm: "Alle"). Exception (since 2026-12-30): the lists opened from an admin's /admin start on "Alle mine afdelinger", and the counts there cover all the admin's departments. A user with more than one department gets an Afdeling dropdown in the title bar (`PageHeader departmentPicker`; lists also offer "Alle mine afdelinger"); a sysadm gets Kunde/Afdeling in the title-bar filter popup. Detail pages use the record's own department. In the client use `afdelingId`; carry the choice into the next page with `withCurrentScope`/`scopeNavigationState`.
- RLS uses `can_access_department(department_id)` (sysadm, home or grant). In Netlify Functions use `findOwnDepartmentIds`, and check any department the client sends against it.
- `active_department_id`, `current_department_id()` and switch-department.mts are retired; `supabase/drop_active_department.sql` removes the column and function once the new client is live on that environment.
- Sysadms belong to no customer: they are listed, created, edited and blocked on `/sysadms` (since 2026-12-29), not on Brugeradministration.
- A sysadm has no home department; a `department_id`/`costumer_id` on a sysadm row is a leftover scope pointer and means nothing.
