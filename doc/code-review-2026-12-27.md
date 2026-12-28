# Code review: whole codebase, 2026-12-27

**Scope:** branch `redesign/reservationsdetaljer`, including the uncommitted step-5 work. The live databases were checked too: staging (owbbihnbocuczbdogzxv) and production (adjnqjziyblusrruqigt), with read-only queries only.

**Method:**
- Six parallel reviews covered: database/RLS, Netlify Functions, client core, booking flow, admin pages + components, and architecture/operations.
- About 50,000 lines were read.
- The most serious findings were then checked again by hand, against the code or the live database. They are marked **✔ checked**.
- No files were changed by the review.

**Baseline:**
- `npm run build` passes.
- `npx vitest run` passes: 40 files, 526 tests.
- oxlint gives warnings only, all of them from before the redesign.

Severity:
- **Critical:** none found.
- **High:** a security hole or a bug that real users will hit.
- **Medium:** a real bug or weakness with a narrower trigger.
- **Low:** hardening, cleanup, or a rare edge case.

---

## Summary

The codebase is in good shape overall:
- There is a clear split between the browser (anon key + RLS) and the Functions (service role + their own permission checks).
- Pure logic is shared between client and server.
- Time handling is careful, and DST is handled correctly.
- Tenant isolation is solid for **reading**.
- The guest-link design is good.
- The staging/production guards fail closed, and the staging refresh script is very carefully built.

The weak spots, in order:
1. **Write permissions in the database** are looser than read permissions. Users can undo their own Tillad_* limits, and admins can attach other customers' vehicles. The grants are also far wider than CLAUDE.md allows.
2. **The Netlify Functions don't check whether the customer is deactivated**, and admins act customer-wide there while RLS is department-scoped.
3. **Blocked vehicles** ("Bloker køretøj") can still be booked and unlocked.
4. **Redesign regressions:** the department choice is lost in a few navigations.
5. **Login/session races** in AuthContext, which are very likely the root cause of earlier "Forbidden"/bounce reports.
6. **Structural:** no migration tooling (drift between the environments), no tests on permissions, unbounded growth of `vehicle_signal_history`.

---

## HIGH

### H1. A deactivated customer's users can still call every Netlify Function ✔ checked
- **Where:**
  - `netlify/functions/_shared/serverAuth.ts:51-69` (`requireRole`), which checks only `deleted_at`.
  - Every Function that uses `requireUser`: set-vehicle-lock, finish-booking, 2hire-vehicle-command, create/update/delete-user, guest-access-admin and others.
  - The guest path in `_shared/guestAccess.ts`.
- **What is wrong:**
  - Deactivation is enforced only in the client, plus in `is_admin()`/`can_access_department()` in RLS.
  - The Functions use the service role, so they bypass that.
  - The user_profiles policy "read your own row" (`auth.uid() = user_id`) has no deactivation check either.
- **Scenario:**
  1. An admin of a customer deactivated for non-payment logs in directly with `signInWithPassword` and gets a valid JWT.
  2. They can now unlock the customer's cars, create users and end bookings.
  3. Existing guest links keep working too.
- **Fix:**
  - In `requireRole`, and in a new `requireActiveUser` that every Function uses, join `costumers.deactivated_at` and return 403 if it is set. Sysadm is exempt.
  - In `resolveGuestRequest`, also refuse when the booking's customer is deactivated.

### H2. A user can remove the Tillad_* limits an admin set on them ✔ checked
- **Where:** the live policies `user_settings_{insert,update,delete}_own_or_admin`, on both environments.
- **What is wrong:** the own-row part of each policy is just `user_id = auth.uid()`, with no limit on `name`. An admin limit is stored as a `false` row, and the user can simply delete or rename it.
- **Scenario:**
  1. An admin turns off `Tillad_ny_reservation` for one user.
  2. The user runs `supabase.from('user_settings').delete().eq('name','Tillad_ny_reservation')`.
  3. The department default takes over again, and the user can book.
- **Fix:** add `name <> ALL(array['Tillad_ny_reservation','Tillad_rediger_reservation','Tillad_slet_reservation','Tillad_reservation_uden_sluttidspunkt'])` to the own-row part of all three policies, in both USING and WITH CHECK. Production has 0 such rows today.

### H3. An admin can attach another customer's vehicle to their own department, then book it ✔ checked
- **Where:** the live policy `vehicle_departments_insert_admin_own_costumer`. It checks that the department belongs to the caller's customer, but not the vehicle.
- **Scenario:**
  1. Admin A inserts (customer B's car, A's department). The vehicle id is a 2hire id, not a secret.
  2. A's users book the car.
  3. B's bookings are blocked by the overlap constraint.
- **Fix:**
  - In WITH CHECK, add `exists (select 1 from vehicle_profiles vp where vp.vehicle_id = vehicle_departments.vehicle_id and vp.costumer_id = current_costumer_id())`.
  - Also add a trigger "vehicle customer = department customer".
  - Production data is clean today.

### H4. Blocked vehicles can be booked, and the booking's Lås op releases the block ✔ checked
- **Where:** AvailablePage/ConfirmPage, the bookings RLS, `set-vehicle-lock.mts` and `guest-vehicle-lock.mts`.
- **What is wrong:**
  - Nothing reads `vehicle_profiles.blocked_at` outside the admin lists. I checked production: no function or policy references it.
  - Lås op sends 2hire "start", the same command as "Frigiv køretøj".
- **Scenario:**
  1. An admin blocks a damaged car.
  2. A user books it and presses Lås op.
  3. The car is drivable, while the app still shows "Blokeret".
- **Fix:**
  - Hide blocked vehicles in AvailablePage.
  - Reject bookings on blocked vehicles in RLS or a trigger.
  - Refuse a non-admin unlock in both lock functions when `blocked_at` is set.
  - Whether existing bookings survive a block is your product decision.

### H5. Grants to `anon`/`authenticated` are far too wide, on both environments
- **What is wrong:**
  - `anon` has full SELECT/INSERT/UPDATE/DELETE/TRUNCATE on most tables. That includes UPDATE on `costumers.twohire_client_secret`, and on production also `departments`.
  - `authenticated` has TRUNCATE and write access to the signal tables, which the client never writes.
- **Why it isn't open today:** every policy is `TO authenticated`, and PostgREST doesn't expose TRUNCATE. The grant is therefore the last fence.
- **Scenario:** one new policy written `TO public`, or a new table without RLS on staging (staging lacks production's `ensure_rls` event trigger), and the table is open to the anonymous key.
- **Fix:**
  - `revoke all on all tables in schema public from anon;`
  - `revoke truncate, references, trigger … from authenticated;`
  - Revoke the unused DML per table.
  - Change the default privileges so it doesn't come back.
  - Diff `role_table_grants` between the environments afterwards.

### H6. The login password is stored in plain text in browser history ✔ checked
- **Where:** `src/pages/LoginPage.tsx:279`. When "i" (Om FLEETii) is tapped, `{ username, password }` is written to `history.state`.
- **Consequence:** history state survives reloads and session restore, so it is written to disk. Any script on the origin can read it.
- **Fix:** keep only the username in the snapshot.

### H7. The department choice is lost in several navigations (redesign regression) ✔ checked
- **UserDetailsPage:** after Opdater, Bloker, Genetabler and Opret (lines 316, 610, 637, 765, 771, 851), it does `navigate("/department", {replace:true})` with no scope.
  - A sysadm then has no customer, and DepartmentPage sends them to /admin.
  - An admin who was looking at department B lands on the Hjemmeafdeling.
- **DepartmentPage:355:** the row click doesn't pass `withCurrentScope`.
- **FleetManagementPage:237-245** (`goToVehicleDetails`): the replace-navigate builds a new `state` object without the existing state. The scope disappears, so Tilbage after opening a car shows the Hjemmeafdeling (sysadm: "Alle").
- **Fix:**
  - Use `navigate(-1)`, or `withCurrentScope({...})` / `withPageScope(location.state, {...})`.
  - Also look through every other replace-navigate that builds a fresh state object.

### H8. Session/profile races in AuthContext
1. **The profile is wiped by a short network error on focus or token refresh** (`AuthContext.tsx:293-378`; I checked the code path, but the trigger needs a network failure at that moment).
   - auth-js sends `SIGNED_IN` every time the tab becomes visible, plus `TOKEN_REFRESHED` about once an hour. Each event reloads profile and departments and overwrites the state.
   - If both tries fail, `profile = null` while `isFullyAuthenticated = true`.
   - The admin sees "Du har ikke tilladelse" and is bounced, a role user to `/booking`, which is Forbidden as well.
   - This is very likely the real cause behind the earlier "Sysadm→/booking Forbidden" report.
   - **Fix:** when the user id is unchanged, keep the profile if the reload fails. Better still, skip the reload entirely and only update `session`.
2. **A page refresh can bounce to "/"** ✔ checked (lines 339-344).
   - `getSession()` (request 1) and `INITIAL_SESSION` (request 2) race. Request 1 is always superseded, yet it still calls `setLoading(false)`.
   - That leaves a window with `loading=false` and `session=null`. ProtectedRoute redirects, and the URL and the page scope are lost.
   - **Fix:** use only `INITIAL_SESSION`, and call `setLoading(false)` only from the request that is actually applied.
3. **The idle timeout can be bypassed** ✔ checked. `SIGNED_IN` (which also fires on focus) resets `LAST_ACTIVITY_KEY`, so a suspended iPhone app is never logged out. **Fix:** reset the clock only on an explicit login.
4. **Idle logout on one device logs the user out everywhere.** `signOut()` defaults to `scope:'global'`. **Fix:** `signOut({ scope: 'local' })`.

---

## MEDIUM

### Security / permissions
- **M1. Admin reach in the Functions is customer-wide, while RLS is department-scoped.**
  - **Customer-wide:** set-vehicle-lock, 2hire-vehicle-command, finish-booking, guest-access-admin, send-vehicle-deletion-request, refresh-vehicle-signals, bulk-import-vehicles, create-user, update-user.
  - **Department-scoped:** delete-user, unblock-user and send-vehicle-request, which go through `findOwnDepartmentIds`.
  - **Consequence:** an admin of department A can unlock or block B's cars, end B's bookings and revoke B's guest links. Through update-user they can even change another admin's email and take over their account.
  - **Decision needed:** a single rule. Memory notes that customer-wide user editing was deliberate, but the vehicle and booking actions are not covered by that note.
- **M2. Support alerts can be flooded.**
  - Non-UUID ids from the body hit Postgres, which returns `invalid input syntax for type uuid: "<value>"` and the Function answers 5xx.
  - `fingerprintFor` doesn't blank quoted literals, so every new string is a new error type and the throttle never applies.
  - That also breaks the rule "5xx only for real server faults".
  - **Fix:** a shared `isUuid()` returning 400, blank `"…"` in the fingerprint, and a global per-hour cap.
- **M3. The guest token is sent to support.** ✔ checked `reportClientError.ts:25` sends `window.location.href`, which is `/gaest#<token>`; the same applies to a recovery link. **Fix:** send `origin + pathname` only.
- **M4. Admins can hard-delete user_profiles through the API.** The `user_profiles_delete_admin_own_department` policy plus the DELETE grant allow it, while the client only ever soft-deletes. **Fix:** revoke DELETE and drop the policy.
- **M5. Admins can update any column of their vehicles**, including `costumer_id` and `vehicle_id`. **Fix:** in WITH CHECK, add `costumer_id = current_costumer_id()`, and revoke UPDATE on `vehicle_id`/`created_at`. HandleVehiclePage sends `costumer_id` unchanged, so that must still pass.
- **M6. `can_access_department()` doesn't check that the department belongs to the user's customer.** A stale or service-role grant could open another customer's department. **Fix:** join `departments` on `costumer_id = up.costumer_id`.
- **M7. The last booking holder can lock (startspærre) and blink the car indefinitely.** With no next booking, `lockEnabled` stays true forever (`src/lib/bookings.ts:494`). **Fix:** cap it, e.g. at 30 min after Slut.
- **M8. Vulnerable dependencies:**
  - nodemailer 9.1.1 has recipient-injection advisories, and user-entered addresses go into the headers. **Fix:** upgrade to 11.
  - papaparse 5.5.4 has a quadratic parse DoS, and it runs server-side in bulk import with no size cap.
  - **Fix:** `npm audit fix` covers papaparse, react-router and vite. Also add a row/size cap to bulk import.
- **M9. TLS is not verified on the connections to production.** `staging-signal-sync.mts` and `refresh-staging.mjs` use `rejectUnauthorized:false`. **Fix:** pin Supabase's CA.

### Correctness
- **M10. Lås/Lås op don't follow the clock.**
  - `useVehicleLockState` computes `lockEnabled`/`unlockEnabled` only on `reload()`.
  - **Consequence:** at the start time the buttons stay grey, and after Slut Lås op stays enabled.
  - **Fix:** schedule a reload at the next boundary, as GuestDrivePage already does.
- **M11. Sysadm on ReservationPage gets settings from the wrong department.** Anvendelse, Standard_varighed, Tillad_uden_slut and ident settings use `afdelingId` (the page scope, often "Alle"), not the department the sysadm picked. **Fix:** use `selectedDepartmentId || afdelingId`.
- **M12. Switching department on ReservationPage keeps stale values:** `bruger`, `anvendelseOption` and `endIgnored`. That can create a booking for a user outside the department. **Fix:** reset them on scope change.
- **M13. AllBookingsPage scopes by the vehicle's departments, not `booking.department_id`.**
  - With shared vehicles, another department's bookings are shown, and Rediger/Slet then fail.
  - The query is also capped at 1000 rows with no paging.
  - **Fix:** filter on `departmentId`, and page or filter server-side.
- **M14. "Alle mine afdelinger" means three different things.**
  - DepartmentPage: the whole customer, which includes departments without a grant.
  - VehiclesPage/Fleet: every department of the customer.
  - AllBookings: granted departments only.
  - **Fix:** use `.in("department_id", availableDepartments)` everywhere.
- **M15. DepartmentDetailsPage lets an admin open non-granted departments.** The Indstillinger there show defaults, and Opdater fails with a raw RLS error. **Fix:** limit the list to `availableDepartments`, or make those departments read-only.
- **M16. Settings page:** switching department with unsaved edits discards them, and in a narrow race can save them to the new department. **Fix:** `key={afdelingId}` on the panel, plus a warning about unsaved changes.
- **M17. Detail pages trust stale router state after a refresh.** UserDetailsPage, BookingDetailsPage and VehicleDetailsPage don't refetch when `state` is present, so Opdater can write stale data over someone else's change. **Fix:** always refetch, as CostumerDetailsPage does.
- **M18. Editing a drop-in booking never re-notifies the guest.** The email still shows the old car and times. **Fix:** a resend after the edit.
- **M19. Clearing a date field makes "Find ledigt køretøj" silently do nothing.** `danishLocalToUtcIso("")` throws a RangeError. **Fix:** ignore empty input and validate in `canContinue`.
- **M20. update-user changes the login email before the last-admin check.** A 409 leaves the auth email and the profile email out of sync. **Fix:** do the check first.
- **M21. Lock rules load a vehicle's entire booking history**, both server-side (`vehicleLock.ts`) and client-side. This costs time on every guest poll and every lock action. Past 1000 bookings the PostgREST cap can also hide the current booking, and the driver is refused. **Fix:** fetch only the neighbouring bookings.
- **M22. Drop-in guest personal data sits in browser history state.** Name, email, phone and driving-licence number are in at least four history entries, so on a shared reception PC the next person can press Back and read them. **Fix:** clear it after Bekræft, or keep it in memory.

### Operations / cost / structure
- **M23. No migration tooling.**
  - About 130 hand-applied SQL files, and nothing records which file ran where.
  - This has already caused two production incidents, and there is more drift today:
    - `user_settings_select_*` differs between the environments.
    - Production's `anon` grants on `departments` differ from staging's.
    - Staging lacks `ensure_rls`.
    - `signal_list` has an extra column on production.
  - **Fix:** Supabase CLI migrations, plus an automated diff of schema, policies and grants between staging and production.
- **M24. `vehicle_signal_history` has no retention.**
  - Production: 4.0 M rows and 1.73 GB of a 1.74 GB database, growing about 150 MB a week; 72% of rows are `position`.
  - The indexes (1.15 GB) are bigger than the data, and `signal_type_timestamp_idx` (284 MB) has been used 4 times.
  - **Fix:** retention or downsampling, and drop the unused index. This is the open reminder from 2026-12-22.
- **M25. staging-signal-sync runs every minute on both sites.**
  - On production it does nothing: 43,200 invocations a month.
  - On staging it re-reads the full 30-minute window each time.
  - **Fix:** use a watermark, and don't schedule it on production.
- **M26. The stale-signal refresh has no server-side cooldown.** The cooldown is a Map in the browser, so offline cars are requested from 2hire by every tab. A call can have 100 cars × 3 signals, which is close to the 10 s timeout. **Fix:** a cooldown in the database, and smaller batches.
- **M27. CI runs only on PRs.** Direct pushes to main deploy without build or test, there is no `npm audit`/Dependabot, and no Node pin (engines/.nvmrc/NODE_VERSION).
- **M28. Permissions have no tests.**
  - There are no tests for serverAuth, for the 38 handlers, for RLS or for AuthContext.
  - Those are exactly the areas with a history of bugs.
  - **Fix:** a role × target matrix test for update/delete/unblock-user and set-vehicle-lock, plus SQL role tests with `request.jwt.claims`.
- **M29. Fail-open environment defaults.**
  - A missing `VITE_DATA_SOURCE` silently gives mock data in the client.
  - In `twoHireClient.ts`, the server sends everything to the 2hire TEST system.
  - **Fix:** fail the build or the call when the variable is missing in production.

---

## LOW (short)

**Data and queries**
- **L1.** List pages fetch whole tables and filter in the browser: AllBookings, ReservationPage's users, AvailablePage's 90 days of bookings, and the NewVehiclePage duplicate-plate check (do that one server-side on a normalised plate).
- **L2.** Unpaged selects can hit the 1000-row cap: liveVehicleDataSource and the sysadm departments list. `useVehicleIdentLookup` can hit URL length limits.
- **L3.** No FK indexes on 15 foreign keys. `departments_department_id_key` duplicates the pkey. 10 policies call `auth.uid()` per row instead of `(select auth.uid())`.
- **L4.** SECURITY DEFINER helpers can be called by any logged-in user: `is_setting_tilladt` and `user_belongs_to_costumer` leak other users' limits and customer membership. `current_department()` and `current_email()` are dead.
- **L5.** An admin can create bookings for a `user_id` in another customer, so confirmation emails reach strangers.

**Department choice and navigation**
- **L6.** A stale department choice is trusted when the user has no grants (`AuthContext.tsx:586`). It should check a "loaded" flag, not the list length.
- **L7.** DepartmentPage `loadUsers` has no cancellation, so a fast A→B switch can show A's list under B's title.
- **L8.** ReservationPage: "Nu" comes back on after Back; with "Nu", Slut can end up before start, which gives a raw Postgres error; after Bekræft, Back + Reserver creates a duplicate booking.

**Errors and noise**
- **L9.** Silent errors: BookingPage shows "ingen reservationer" on a network error, and `void refreshVehicles()` leaves its rejections unhandled, so they are reported to support.
- **L10.** BookingDetailsPage treats a vehicle with no online signal as online, which is inconsistent with `vehicleHealth.ts`.
- **L11.** Anonymous POSTs to the auth hook or webhook without a configured secret give 500 plus an alert.

**Dead code, imports and leftovers**
- **L12.** `useScopeSwitch`/`useScopeSwitchGroup` are now shims that always return `isSwitching:false`, so "Vent…" and the error popups can never appear. There are also dead components (DashboardTile, FieldList, PageSectionBody, VehicleMapCard) and unused exports (`canManageDropIns`, `SETTINGS_ROW_CLASSNAME`, `SIGNAL_READER_ROLE`).
- **L13.** Leftover Data Filter writers: `delete-draft-costumer.mts:114` and `refresh-staging.mjs` still write `active_department_id`. They must be removed together with `drop_active_department.sql`.
  - `receptionist_role_add/remove.sql` at the top level of supabase/ would roll back `can_access_department` if re-run; move them to `applied/`.
  - Two sysadms on production still have leftover scope pointers.
- **L14.** The bulk import page ignores the scope it was opened with. CostumerNewPage has no CVR/email/phone format validation.

**Performance and bundle**
- **L15.** The AuthContext provider value isn't memoized, so every navigation re-renders every `useAuth()` consumer.
- **L16.** Every details page reloads the whole fleet (`refreshVehicles()`). **Fix:** a per-vehicle refresh.
- **L17.** framer-motion (112 KB gzip) is loaded eagerly for one fade-in. A CSS keyframe does the same.
- **L18.** The PWA precaches every lazy chunk (1.3 MB), which cancels the effect of lazy loading. This is a deliberate trade-off.

**Headers, hosting and repo safety**
- **L19.** CSP `connect-src *.supabase.co` allows any Supabase project. Google Fonts sends visitors' IPs to Google (GDPR). There is no Permissions-Policy.
- **L20.** The refresh-staging workflow can run from any branch with the production secrets. **Fix:** a GitHub Environment with reviewers. Staging holds real production personal data; record that decision for GDPR.
- **L21.** The repo is in OneDrive, which has caused known problems already, and .env plus screenshots of real data are synced to the cloud.

**Small leaks, oversized files and stale comments**
- **L22.** Small items:
  - `isPageReload()` counts every mount after an F5 as a reload, and the helper is duplicated.
  - `useReverseGeocode` can leave `addressLoading` stuck.
  - `useIdentSettings` caches a failed fetch for the whole session.
  - Inner-card scrolling doesn't count as activity for the idle timeout (scroll doesn't bubble).
  - `geoapify-reverse-geocode.mts:108` compares timestamps as text.
  - Long sequential loops can exceed 10 s: delete-costumer, 2hire-subscribe, bulk import.
  - `error_alerts` is never pruned.
- **L23.** Oversized files:

  | Lines | File | Suggested split |
  |---|---|---|
  | 1287 | UserDetailsPage | form hook + grants card + actions |
  | 884 | TestCenterPage | |
  | 844 | VehicleCreatePage | |
  | 839 | ReservationPage | |
  | 838 | CostumerDetailsPage | |
  | 742 | PageHeaderView | TopIconRow, TitleBarDepartmentSelect, FilterPopup |

  - 33 files call Supabase directly. **Fix:** a `src/lib/data/<domain>.ts` layer.
  - Duplicated Booking types and table renderers across AllBookings, Reception and AvailablePage.
- **L24.** Stale comments still describe the old Data Filter: PageHeaderView `hasActiveFilter`, AllBookingsPage, AdminFrontpage `goToVehiclesOrUsers`, AuthContext:391, and `scripts/ui-overview/pages.mjs:226`.

### UI rules (CLAUDE.md)
- **Red used for things that aren't problems:** the filter button when a filter is active, and the INSTALLATIONER badge.
- **Touch targets under 44 px:** FieldInfoButton "?" (20 px), the selects in the filter popup (about 28 px), and the TimeSelect options.
- **ConfirmDialog on a non-destructive action:** StandardSettings "Opdater".
- **Header:** `compact` on BookingsPage and BookingPage; SetPasswordPage has no `PageHeader title`.
- **No Escape close:** Modal and ConfirmDialog have no dialog semantics (`role="dialog"`, focus trap, Escape). InlinePopup, FieldInfoButton and several popups don't close on Escape either. **Fix:** a shared `useDismiss` hook.
- **AllBookingsPage "?":** a timed InlinePopup instead of FieldInfoButton.
- **GuestDrivePage:** no data age ("kl. HH:MM") and no offline hint.
- **ConfirmPage:298:** shows `vehicle.plate` without honouring `useVehicleIdent`.
- **Not a violation:** Tailwind `hover:` classes are fine. Tailwind v4 wraps them in `@media (hover:hover)`.

---

## Checked and found sound
- **Read access:** RLS is on for every table, every policy is `TO authenticated`, views are `security_invoker`, and the 2hire secret can't be read by the client.
- **Function caller checks:**
  - The JWT is verified, roles are always re-read from the database, and archived callers are refused.
  - Only a sysadm can create a sysadm, and the last admin is protected.
  - Seed functions can't run on production.
- **Webhooks:** the 2hire webhook checks HMAC with timingSafeEqual and is safe against replay. The Send Email hook checks its signature with a 5-minute window.
- **Guest links:**
  - 256-bit tokens, only hashes stored, carried in the URL fragment.
  - Rate limit, revoke beats resend, anonymisation after 30 days.
- **Bookings:**
  - The overlap constraint is in the database, and 23P01 is mapped to a friendly message.
  - Lås/Lås op are always two identical buttons, and ConfirmDialog is used on every destructive action.
- **Time handling:** time.ts is DST-correct, and no local Date getters are used anywhere (apart from a mock file).
- **pageScope:** robust against malformed state, and the stable functions can't loop effects.
- **PWA:** the service worker caches no API responses, and the stale-chunk reload can't loop.
- **CLAUDE.md conventions:** 37 of 38 Functions use `withErrorReporting` (the exception is deliberate), and every file carries comments.
- **The SQL files themselves:** `department_access_simple.sql` and `drop_active_department.sql` are correct (apart from the ordering in L13), and the rewrite regex matches every live production policy.

---

## Recommended order
1. **Small, high-value SQL fixes**, on both environments:
   - H2 (user_settings), H3 (vehicle_departments), H5 (revoke the grants)
   - M4–M6 (user_profiles DELETE, vehicle UPDATE, `can_access_department` customer check)
2. **Functions:**
   - H1 (deactivated customer), H4 (blocked vehicle), M2 (UUID validation + fingerprint), M3 (guest token), M7 (lock cap)
   - Plus the M1 rule, once you have decided it.
3. **Redesign regressions and the login password:** H6, H7, M11–M14, plus L13 before the drop SQL is applied.
4. **AuthContext races (H8),** with tests this time.
5. **Dependencies (M8)** and **CI on push plus audit (M27).**
6. **Structural:** migrations plus an automated diff (M23), signal retention (M24), and permission tests (M28).
