# FLEETii webapp — architecture overview

A living document for onboarding new contributors. Update it alongside the
code as the architecture actually changes — this is a map, not a spec; if it
drifts from reality, fix the map. Danish domain terms (Afdeling, Bruger,
Reservation, etc.) are explained in [CLAUDE.md](../CLAUDE.md), which also has
the working conventions (time handling, table grants, error alerts, home vs.
active department) worth reading before making changes.

*Last reviewed: 2026-12-07.*

## What this is

A Danish-language fleet/vehicle-reservation admin tool: costumers (companies)
register vehicles fitted with 2hire's telematics hardware, their employees
book/end trips through the app, and admins manage users, departments, and the
fleet. Admins can also book a vehicle for a walk-in visitor with no account
(a *drop-in* reservation), who then unlocks it through an emailed link. It's a
single-page React app backed by Supabase (Postgres + Auth) and a set of
Netlify Functions for anything that needs a privileged key or talks to an
external API.

## System diagram

```mermaid
flowchart LR
    subgraph Client["Browser"]
        SPA["React SPA\n(Vite + TypeScript + Tailwind)"]
    end

    subgraph Netlify["Netlify"]
        CDN["Static hosting\n(dist/)"]
        FN["Netlify Functions\nnetlify/functions/*.mts"]
    end

    DB[("Supabase\nPostgres + Auth + RLS")]
    TwoHire["2hire Adapter API\n(telematics: lock/unlock, GPS, signals)"]
    Lookups["MotorAPI · cvrapi.dk · Geoapify\n(plate, CVR, address lookups)"]
    SMTP["SMTP (DanDomain)\nsender admin@fleetii.dk"]

    SPA -->|static assets| CDN
    SPA -->|"supabase-js, anon key\n(RLS-scoped to the caller)"| DB
    SPA -->|"fetch, bearer JWT\n(or guest token on /gaest)"| FN
    FN -->|"service-role key\n(bypasses RLS)"| DB
    FN -->|"OAuth2 client-credentials"| TwoHire
    TwoHire -->|"webhook, HMAC-signed"| FN
    FN --> Lookups
    FN -->|SMTP| SMTP
    DB -->|"Auth emails\n(password reset)"| SMTP
```

## Frontend

- **Stack**: React 19 + TypeScript, Vite build, Tailwind CSS v4, React
  Router v7 (client-side routing), Framer Motion (page transitions), Leaflet
  (fleet map), installable as a PWA (service worker via Workbox). No
  server-side rendering — plain SPA, `dist/` served as static files by
  Netlify with a catch-all redirect to `index.html`
  ([netlify.toml](../netlify.toml)) so deep links work.
- **Entry point**: [src/App.tsx](../src/App.tsx) declares every route, each
  wrapped in `<ProtectedRoute>` (redirects unauthenticated users to `/`,
  optionally gates by role — see Roles below). The only deliberately public
  routes are `/about` and `/gaest` (the drop-in guest's page, authenticated
  by the token in its emailed link instead of a login).
- **App-wide state via React Context**, not a global store library:
  - [AuthContext](../src/contexts/AuthContext.tsx) — the Supabase Auth
    session plus the app's own `user_profiles` row (role, home and active
    department, costumer). This is the source of truth for "who is logged
    in" and "which department are they working in" — pages read it via
    `useAuth()` (`afdelingId` is the active department) rather than querying
    Supabase directly for identity. Also owns the idle-timeout logic and the
    "must change password" / password-recovery redirect.
  - [VehicleContext](../src/contexts/VehicleContext.tsx) — the fleet list and
    live GPS positions, loaded once a user is fully authenticated. The
    *actual* data source (mock fixtures vs. Supabase-backed vs. live 2hire)
    is resolved by `src/lib/vehicleDataSource/`, selected by the
    `VITE_DATA_SOURCE` env var (`mockup-data` / `2hire-test-adaptor` /
    `2hire-production-adaptor`) — the one setting that decides which
    environment both the client *and* the Netlify Functions treat as "real".
- **Data Filter** ([PageHeader](../src/components/PageHeader.tsx)): the
  header's Kunde/Afdeling selector. For an admin or user, switching it
  updates `user_profiles.active_department_id` directly (RLS allows only
  departments they hold a grant for); RLS then scopes everything to that
  department. A sysadm, who has no grants, switches via
  `switch-department.mts` instead. See CLAUDE.md's "Home department vs.
  active department".
- **Pages** (`src/pages/`, ~32 files) are the routed screens;
  **components** (`src/components/`) are shared building blocks
  (`PageHeader`, `PageShell`/`PageSection` layout, popups, glyphs,
  `ErrorBoundary`, etc.); **hooks** (`src/hooks/`) wrap small pieces of
  reusable stateful logic (lock state, booking lifecycle, scope switching,
  stale-signal refresh, idle-flag popups).
- **`src/lib/`** holds the pure logic, most of it unit-tested with Vitest
  (`*.test.ts` next to the file). Notable pieces:
  - `time.ts` — the only place Danish time is handled. All timestamps are
    UTC instants; Danish time is used only for display, for reading typed
    input, and for deciding the calendar day (rule in CLAUDE.md).
  - `roles.ts` — the shared role checks (`isSysadm`, `isAnyAdmin`, …).
  - `appVersion.ts` / `versionNumber.ts` — the `MAJOR.PR` version on /about,
    computed at build time by `vite.config.ts` (no release step).
  - `featureFlags.ts` — build-time switches for unfinished features (e.g.
    `SHOW_BLINK_HORN`).
  - `reportClientError.ts` — sends browser-side failures to support (see
    Error alerts below).

## Backend: Netlify Functions

Anything that needs a privileged key (Supabase service-role, 2hire client
secret, SMTP credentials, lookup API tokens) or must not be trusted to the
browser lives in [netlify/functions/](../netlify/functions/) — small,
single-purpose `.mts` files, not a general API layer. The client calls them
with `fetch` + its own bearer JWT; each function re-verifies that JWT against
Supabase itself (`_shared/serverAuth.ts`'s `requireUser`/`requireAdmin`/
`requireSysadm`) before doing anything privileged, since the service-role key
alone proves nothing about who's calling. The two public guest functions
verify the drop-in link token instead. Every function is wrapped in
`withErrorReporting(...)` (see Error alerts below).

| Function | Purpose |
| --- | --- |
| `create-user.mts`, `update-user.mts`, `delete-user.mts`, `unblock-user.mts` | User lifecycle (Supabase Auth user + `user_profiles` row + welcome email) |
| `bulk-import-users.mts`, `bulk-import-vehicles.mts` | CSV/JSON import flows |
| `switch-department.mts` | The Data Filter for a sysadm — sets which costumer/department (or "Alle") they are working in; admins and users switch without a Function |
| `complete-password-change.mts` | First-login / recovery password change (sets the password and clears `must_change_password` in one step) |
| `finish-booking.mts` | "Afslut" — ends a running booking now (a Function because a regular user's UPDATE RLS can't set this) |
| `send-booking-confirmation.mts` | Emails the booked user when a new booking is confirmed |
| `create-drop-in-booking.mts` | Drop-in: creates the guest booking + guest row + emailed link in one call, rolling back if any step fails |
| `guest-access-admin.mts` | Drop-in: "Send email igen" (fresh token) / "Tilbagekald adgang" for a guest link |
| `guest-booking-status.mts`, `guest-vehicle-lock.mts` | Drop-in, **public**: what `/gaest` shows, and the guest's Lås/Lås op — token-authenticated, same lock-window rules as a regular user |
| `anonymize-drop-in-guests.mts` | **Scheduled** (daily 03:15 UTC): anonymises drop-in guest data 30 days after the booking ended |
| `set-vehicle-lock.mts` | Sends the real 2hire lock/unlock command *and* persists the resulting state |
| `2hire-register-vehicle.mts`, `2hire-vehicle-command.mts`, `2hire-board-profiles.mts`, `2hire-subscribe.mts`, `2hire-webhook.mts` | 2hire integration — see below |
| `refresh-vehicle-signals.mts` | Re-reads stale-looking signals from 2hire before the vehicle-health marker shows a warning |
| `delete-vehicle.mts`, `send-vehicle-request.mts`, `send-vehicle-deletion-request.mts` | Vehicle lifecycle + the email-based Opret/Nedlæg order flow to FLEETii staff |
| `delete-costumer.mts`, `delete-draft-costumer.mts` | Costumer deletion; the draft variant undoes a costumer whose 2hire registration was never finished |
| `motorapi-vehicle-lookup.mts` | Danish plate/stelnummer lookup via MotorAPI |
| `cvr-lookup.mts` | Company lookup by CVR number via cvrapi.dk (fills in the new-costumer form) |
| `geoapify-reverse-geocode.mts` | GPS position → human-readable address via Geoapify |
| `report-client-error.mts` | Receives browser-side errors and passes them to the support alert |
| `2hire-raw-command.mts`, `2hire-read-signal.mts`, `2hire-backfill-vehicle-signals.mts` | Sysadm tools on `/test-center`: raw 2hire request, read one signal, one-off signal backfill |
| `seed-test-bookings.mts`, `seed-vehicle-health.mts` | Test-data seeding on `/test-center` (refused on production) |

`netlify/functions/_shared/` holds the reusable pieces: `serverAuth.ts`
(identity/role checks), `adminClient.ts` (service-role client),
`twoHireClient.ts` + `twoHireCredentials.ts` (2hire HTTP client +
per-costumer credential resolution — see below), `vehicleLock.ts` (lock
window rules + command, shared by users and guests), `guestAccess.ts`
(drop-in tokens, access window, guest email), `persistVehicleSignal.ts`,
`mailer.ts` (SMTP), `errorReport.ts` (support alerts), `userAccount.ts`,
`departmentLookup.ts`, `siteUrl.ts`, `http.ts`, `fetchWithTimeout.ts`,
`concurrency.ts`, `testDataGuard.ts` (blocks test-data seeding on
production), `webhookSignature.ts` (HMAC verification for 2hire's webhook).

## Database: Supabase

- **Postgres + Auth + Row-Level Security**, one project per environment (see
  Environments below). `user_profiles.role` (`user` / `admin` / `sysadm`)
  plus `department_id` (home department), `active_department_id` (Data
  Filter choice) and `costumer_id` are the source of truth for
  authorization. RLS policies scope most tables to "the department you are
  working in" via `current_department_id()`, or to "your own costumer", with
  `is_sysadm()` bypasses where a platform-wide view is needed.
- **`supabase/applied/`** is an incremental migration log (160+ files) —
  **not a full schema dump**. Core tables predate this convention and only
  exist in the live databases; see CLAUDE.md for how to actually clone a
  project's schema. Apply every new SQL file to both staging and production.
- **Grants**: since 2026-10-30 Supabase no longer auto-grants new tables to
  the API roles, so every SQL file that creates (or renames/recreates) a
  table must grant explicitly in the same file — see CLAUDE.md. A bare
  "permission denied" is usually a missing grant, not a missing policy.
- **Notable data**:
  - `bookings` — reservations; `start`/`end` are UTC `timestamptz`.
    A drop-in booking has `is_guest = true` and `user_id` NULL.
  - `booking_guests` — the drop-in guest's personal data + the link token's
    hash. Readable only by admins/sysadm, never writable from the client.
    `guest_access_log` is the audit trail and rate-limit counter
    (service-role only).
  - `vehicle_signals` — a view over `vehicle_signals_latest`; writes go
    through `upsert_vehicle_signal_if_newer()`.
  - `error_alerts` — throttle state for support alert emails.

## External integrations

### 2hire (telematics)

The vehicles' hardware/telemetry provider — lock/unlock commands, GPS,
fuel/battery level, trip state. Three separate hosts, picked by
`VITE_DATA_SOURCE`:

| Host | Used for |
| --- | --- |
| `test.adapter.2hire.io` | Auth, vehicle registration, commands, webhook subscription — the default/staging target (`getTwoHireBaseUrl()` in `twoHireClient.ts`) |
| `e2e.adapter.2hire.io` | Device creation + trip simulation for local/test tooling only (`e2e-*` helpers in `twoHireClient.ts`) |
| `adapter.2hire.io` | The real production fleet — only reachable when `VITE_DATA_SOURCE=2hire-production-adaptor` |

**Per-costumer credentials**: each costumer can have its own 2hire
sub-account (`costumers.twohire_client_id`, readable; `twohire_client_secret`,
service-role-only). `resolveTwoHireCredentials()` decides which credential
set an operation uses, always resolved server-side from the actual
vehicle/order being acted on — never trusted from the client. Every
operation, including a sysadm-initiated one, authenticates as the *target*
costumer's own sub-account, in every environment (staging costumers point
their columns at the test adapter's credential). If the costumer has no
credential configured, the operation fails with a `TwoHireNotConfiguredError`
(reported as HTTP 409, a FLEETii configuration problem — not a 502 2hire
outage); there is no fallback to the global credential. The global
`TWOHIRE_CLIENT_ID`/`SECRET` credential is used only by explicitly
cross-costumer sysadm tooling (`2hire-raw-command.mts`, `2hire-subscribe.mts`).

2hire delivers webhook events (`2hire-webhook.mts`), HMAC-signed with
`TWOHIRE_WEBHOOK_SECRET`. That secret is captured by 2hire at
`2hire-subscribe.mts` call time, not read live on every delivery — rotating
the env var alone breaks signature verification until `2hire-subscribe` is
re-run. `2hire-subscribe` unsubscribes before resubscribing, because
duplicate subscriptions caused signature failures.

### Lookups

- **MotorAPI** (`motorapi-vehicle-lookup.mts`) — Danish vehicle registry by
  plate/stelnummer, behind the "i" button on VehicleCreatePage's Nummerplade
  field. Authenticated via `X-AUTH-TOKEN`.
- **cvrapi.dk** (`cvr-lookup.mts`) — company details by CVR number on
  CostumerNewPage.
- **Geoapify** (`geoapify-reverse-geocode.mts`) — GPS position → address,
  worldwide, Danish-language results.

### Email

All app email goes out over plain SMTP from **`admin@fleetii.dk`** (DanDomain
MailHotel, `asmtp.dandomain.dk:587`), configured via `SMTP_HOST`/`SMTP_PORT`/
`SMTP_USER`/`SMTP_PASS`/`SMTP_FROM` and sent by `_shared/mailer.ts`:

| Email | To | Sent by |
| --- | --- | --- |
| Welcome (with temporary password) | The new user | `create-user.mts`, `bulk-import-users.mts` |
| Booking confirmation | The booked user | `send-booking-confirmation.mts` |
| Drop-in link to `/gaest` | The guest | `create-drop-in-booking.mts`, `guest-access-admin.mts` |
| Vehicle Opret/Nedlæg order | `MAIL_RECEIVER` (env var) | `send-vehicle-request.mts`, `send-vehicle-deletion-request.mts` |
| Internal-error alert | `SUPPORT_ALERT_EMAIL` (env var) | `_shared/errorReport.ts` |

Password-reset emails are different: Supabase Auth sends them itself, using
its own copy of the same mailbox's credentials (Supabase Dashboard →
Authentication → SMTP Settings). When SMTP login fails, check both places.

### Error alerts to support

Throws and 5xx answers from any Function, mail failures, and browser-side
failures (through `report-client-error.mts`) are emailed to
`SUPPORT_ALERT_EMAIL`, at most once per error type per hour (throttled in
`error_alerts`). If the variable is unset, errors are only logged. Return 4xx,
not 5xx, for user mistakes so they don't alert. Details in CLAUDE.md.

## Roles & authorization

Four roles, checked both client-side (`ProtectedRoute`'s `requireAdmin` /
`requireRole`, and per-page UI branching via `src/lib/roles.ts`) and
server-side (RLS policies + `_shared/serverAuth.ts`'s
`requireAdmin`/`requireSysadm` in every privileged Function — the client-side
check is UX only, never the actual security boundary):

- **`user`** (Bruger) — books/ends its own reservations, within the
  department's `Tillad_*` settings. Lands on `/booking`.
- **`admin`** (Administrator) — manages one costumer's users, vehicles,
  departments and bookings, and makes drop-in reservations. Lands on
  `/admin`.
- **`sysadm`** (Systemadministrator) — platform-wide superset of `admin`
  (every `requireAdmin` route also lets it in), plus its own routes for
  cross-costumer administration (`/costumers`, `/costumer-details`,
  `/sysadm-installations`, `/vehicle-create`, `/vehicle-delete`,
  `/settings-superadmin`, `/test-center`). Has no home department; its
  `department_id`/`costumer_id` are just the Data Filter's current scope,
  reset to "Alle" on every login. Also lands on `/admin`.

- **`receptionist`** (Receptionist, experimental since 2026-12-08) — makes
  and manages drop-in reservations only, in their own department(s) (home
  department + `user_departments` grants): edit, cancel, resend/revoke the
  guest link, lock/unlock within the guest's window. Lands on `/reception`.
  Database side in `supabase/applied/receptionist_role_add.sql`, undone by
  `receptionist_role_remove.sql`.

Drop-in guests are not a role: they have no account and only reach the two
public guest Functions through their link token.

## Environments & deployment

Two real deployments from the same codebase — see CLAUDE.md's "Environments"
section for the details:

| | Branch | Site | Supabase project | 2hire target |
| --- | --- | --- | --- | --- |
| **Staging** | `main` | `dev.fleetii.dk` (`fleetii-webapp-staging`) | `owbbihnbocuczbdogzxv` | test adapter |
| **Production** | `production` | `app.fleetii.dk` (`fleetii-webapp-production`) | `adjnqjziyblusrruqigt` | real fleet |

- Pushing to `main` deploys to staging automatically (Netlify auto-deploy) —
  this is where day-to-day development happens, no ceremony required.
  /about shows "Testmiljø" on anything but production.
- Promoting to production is a deliberate two-step, human-gated process:
  open a PR from `main` into `production`, wait for the required
  `build-and-test` GitHub Actions check ([ci.yml](../.github/workflows/ci.yml))
  to pass, then merge only after a *separate*, explicit go-ahead — never
  chained automatically off a green CI run, even for a trivial change.
- The version shown on /about is `MAJOR.PR`: `MAJOR` from `package.json`,
  `PR` the newest merged pull request in the build's history. It updates by
  itself; there is no version bump when promoting.
- `.env.example` documents every environment variable and which side (client
  build vs. Functions-only) reads it — `VITE_`-prefixed variables end up in
  the client bundle, so secrets never get that prefix.

## Where to go next

- **CLAUDE.md** — domain glossary, gotchas, working conventions.
- **`supabase/applied/`** — migration history (read chronologically for how
  a given table/policy evolved).
- **`netlify/functions/_shared/`** — the shared server-side building blocks
  most Functions are composed from.
- **`public/manualer/`** — the four user manuals (Bruger, Administrator,
  Systemadministrator, Receptionist), served from the app itself.
