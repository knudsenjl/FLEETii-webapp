-- RLS permission tests (code review 2026-12-27, M28).
--
-- Runs a role × target matrix against the real policies, as the
-- `authenticated` role with request.jwt.claims set (exactly what PostgREST
-- does for a logged-in browser), and returns one row per check with
-- expected/actual/ok. Everything happens inside ONE transaction that ends in
-- ROLLBACK, so the fixture rows (two costumers plus a deactivated one,
-- departments, users, vehicles) never persist.
--
-- Run it on STAGING only (Supabase SQL editor, or psql as postgres). It
-- inserts into auth.users inside the transaction; the on_auth_user_created
-- trigger creates the user_profiles rows, which are then given their roles.
-- Fixture ids all start with eeeeeeee- so they can't collide with real rows.
--
-- What "ok = false" means: the policy no longer does what the comment on
-- that check says. Fix the policy (or, if the rule changed on purpose,
-- the check).
begin;

create temp table perm_results (n serial, check_name text, expected text, actual text);

-- Records one result. Called as postgres, after `reset role`.
create function pg_temp.record_check(check_name text, expected anyelement, actual anyelement) returns void
language sql as $$ insert into perm_results (check_name, expected, actual) values (check_name, expected::text, actual::text) $$;

-- Short fixture name for a fixture id (S, AA, UA … for users; A, B, D, X, Z
-- for departments), so the result labels are readable.
create function pg_temp.who(u uuid) returns text language sql as $$
  select coalesce(case right(u::text, 3)
    when '101' then 'S' when '102' then 'AA' when '103' then 'UA' when '104' then 'RA'
    when '105' then 'UX' when '106' then 'UDEL' when '107' then 'UZ'
    when '0a1' then 'A' when '0b1' then 'B' when '0d1' then 'D' when '0e1' then 'X' when '0f1' then 'Z' end, u::text)
$$;

-- ---------------------------------------------------------------------------
-- Fixtures
--   Costumer 1: departments A, B, D.  Costumer 2: department X.
--   Costumer 3 (deactivated): department Z.
--   sysadm S · admin AA (home A, grant B, plus a stray grant for X) ·
--   user UA (home A) · receptionist RA (home A) · user UX (costumer 2) ·
--   archived user UDEL (home A) · user UZ (deactivated costumer 3)
--   vehicles VA (A), VB (B), VD (D), VX (X)
-- ---------------------------------------------------------------------------
insert into public.costumers (costumer_id, name, deactivated_at) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'TEST Kunde 1', null),
  ('eeeeeeee-0000-4000-8000-000000000002', 'TEST Kunde 2', null),
  ('eeeeeeee-0000-4000-8000-000000000003', 'TEST Kunde 3 (deaktiveret)', now());

insert into public.departments (department_id, name, costumer_id) values
  ('eeeeeeee-0000-4000-8000-0000000000a1', 'TEST A', 'eeeeeeee-0000-4000-8000-000000000001'),
  ('eeeeeeee-0000-4000-8000-0000000000b1', 'TEST B', 'eeeeeeee-0000-4000-8000-000000000001'),
  ('eeeeeeee-0000-4000-8000-0000000000d1', 'TEST D', 'eeeeeeee-0000-4000-8000-000000000001'),
  ('eeeeeeee-0000-4000-8000-0000000000e1', 'TEST X', 'eeeeeeee-0000-4000-8000-000000000002'),
  ('eeeeeeee-0000-4000-8000-0000000000f1', 'TEST Z', 'eeeeeeee-0000-4000-8000-000000000003');

insert into auth.users (id, email) values
  ('eeeeeeee-0000-4000-8000-000000000101', 'perm-test-s@example.test'),
  ('eeeeeeee-0000-4000-8000-000000000102', 'perm-test-aa@example.test'),
  ('eeeeeeee-0000-4000-8000-000000000103', 'perm-test-ua@example.test'),
  ('eeeeeeee-0000-4000-8000-000000000104', 'perm-test-ra@example.test'),
  ('eeeeeeee-0000-4000-8000-000000000105', 'perm-test-ux@example.test'),
  ('eeeeeeee-0000-4000-8000-000000000106', 'perm-test-udel@example.test'),
  ('eeeeeeee-0000-4000-8000-000000000107', 'perm-test-uz@example.test');

update public.user_profiles up set role = v.role, department_id = v.dept::uuid, costumer_id = v.cust::uuid, deleted_at = v.deleted::timestamptz
from (values
  ('eeeeeeee-0000-4000-8000-000000000101', 'sysadm',       null,                                   null,                                   null),
  ('eeeeeeee-0000-4000-8000-000000000102', 'admin',        'eeeeeeee-0000-4000-8000-0000000000a1', 'eeeeeeee-0000-4000-8000-000000000001', null),
  ('eeeeeeee-0000-4000-8000-000000000103', 'user',         'eeeeeeee-0000-4000-8000-0000000000a1', 'eeeeeeee-0000-4000-8000-000000000001', null),
  ('eeeeeeee-0000-4000-8000-000000000104', 'receptionist', 'eeeeeeee-0000-4000-8000-0000000000a1', 'eeeeeeee-0000-4000-8000-000000000001', null),
  ('eeeeeeee-0000-4000-8000-000000000105', 'user',         'eeeeeeee-0000-4000-8000-0000000000e1', 'eeeeeeee-0000-4000-8000-000000000002', null),
  ('eeeeeeee-0000-4000-8000-000000000106', 'user',         'eeeeeeee-0000-4000-8000-0000000000a1', 'eeeeeeee-0000-4000-8000-000000000001', '2026-12-01T00:00:00Z'),
  ('eeeeeeee-0000-4000-8000-000000000107', 'user',         'eeeeeeee-0000-4000-8000-0000000000f1', 'eeeeeeee-0000-4000-8000-000000000003', null)
) as v(user_id, role, dept, cust, deleted)
where up.user_id = v.user_id::uuid;

-- AA's grant for B is real; the grant for X (another costumer's department)
-- is the kind of stray row can_access_department must ignore.
insert into public.user_departments (user_id, department_id) values
  ('eeeeeeee-0000-4000-8000-000000000102', 'eeeeeeee-0000-4000-8000-0000000000b1'),
  ('eeeeeeee-0000-4000-8000-000000000102', 'eeeeeeee-0000-4000-8000-0000000000e1');

insert into public.vehicle_profiles (vehicle_id, costumer_id) values
  ('eeeeeeee-0000-4000-8000-000000000301', 'eeeeeeee-0000-4000-8000-000000000001'),
  ('eeeeeeee-0000-4000-8000-000000000302', 'eeeeeeee-0000-4000-8000-000000000001'),
  ('eeeeeeee-0000-4000-8000-000000000303', 'eeeeeeee-0000-4000-8000-000000000001'),
  ('eeeeeeee-0000-4000-8000-000000000304', 'eeeeeeee-0000-4000-8000-000000000002');
insert into public.vehicle_departments (vehicle_id, department_id) values
  ('eeeeeeee-0000-4000-8000-000000000301', 'eeeeeeee-0000-4000-8000-0000000000a1'),
  ('eeeeeeee-0000-4000-8000-000000000302', 'eeeeeeee-0000-4000-8000-0000000000b1'),
  ('eeeeeeee-0000-4000-8000-000000000303', 'eeeeeeee-0000-4000-8000-0000000000d1'),
  ('eeeeeeee-0000-4000-8000-000000000304', 'eeeeeeee-0000-4000-8000-0000000000e1');

-- Users may make reservations in every test department (so a refusal below
-- comes from the department rule, not from a missing Tillad_ny_reservation).
insert into public.department_settings (name, department_id, value_bool)
select 'Tillad_ny_reservation', d, true
from unnest(array['eeeeeeee-0000-4000-8000-0000000000a1', 'eeeeeeee-0000-4000-8000-0000000000b1',
                  'eeeeeeee-0000-4000-8000-0000000000d1', 'eeeeeeee-0000-4000-8000-0000000000e1']::uuid[]) as d
on conflict (name, department_id) do update set value_bool = true;

-- A booking in A by UA, for the visibility checks.
insert into public.bookings (vehicle_id, department_id, user_id, start, "end") values
  ('eeeeeeee-0000-4000-8000-000000000301', 'eeeeeeee-0000-4000-8000-0000000000a1', 'eeeeeeee-0000-4000-8000-000000000103',
   '2030-01-01T08:00:00Z', '2030-01-01T09:00:00Z');

-- ---------------------------------------------------------------------------
-- Checks. Each block: switch to the caller, run, `reset role`, record.
-- A refused write raises insufficient_privilege (42501) inside its own
-- sub-block (rolled back to a savepoint, which also undoes that block's role
-- switch); any other error is recorded as "error: …" so a broken check can't
-- pass as a refusal.
-- ---------------------------------------------------------------------------
do $$
declare
  s    constant uuid := 'eeeeeeee-0000-4000-8000-000000000101';
  aa   constant uuid := 'eeeeeeee-0000-4000-8000-000000000102';
  ua   constant uuid := 'eeeeeeee-0000-4000-8000-000000000103';
  ra   constant uuid := 'eeeeeeee-0000-4000-8000-000000000104';
  ux   constant uuid := 'eeeeeeee-0000-4000-8000-000000000105';
  udel constant uuid := 'eeeeeeee-0000-4000-8000-000000000106';
  uz   constant uuid := 'eeeeeeee-0000-4000-8000-000000000107';
  dept_a constant uuid := 'eeeeeeee-0000-4000-8000-0000000000a1';
  dept_b constant uuid := 'eeeeeeee-0000-4000-8000-0000000000b1';
  dept_d constant uuid := 'eeeeeeee-0000-4000-8000-0000000000d1';
  dept_x constant uuid := 'eeeeeeee-0000-4000-8000-0000000000e1';
  dept_z constant uuid := 'eeeeeeee-0000-4000-8000-0000000000f1';
  va constant uuid := 'eeeeeeee-0000-4000-8000-000000000301';
  vb constant uuid := 'eeeeeeee-0000-4000-8000-000000000302';
  vd constant uuid := 'eeeeeeee-0000-4000-8000-000000000303';
  vx constant uuid := 'eeeeeeee-0000-4000-8000-000000000304';
  fixture_users constant uuid[] := array[s, aa, ua, ra, ux, udel, uz];
  fixture_vehicles constant uuid[] := array[va, vb, vd, vx];
  caller uuid;
  target uuid;
  b boolean;
  n int;
  outcome text;
begin
  -- can_access_department: Hjemmeafdeling + grants of the own costumer; sysadm everything.
  for caller, target, b in
    select * from (values
      (aa, 'eeeeeeee-0000-4000-8000-0000000000a1'::uuid, true),   -- home
      (aa, 'eeeeeeee-0000-4000-8000-0000000000b1'::uuid, true),   -- grant
      (aa, 'eeeeeeee-0000-4000-8000-0000000000d1'::uuid, false),  -- same costumer, not own
      (aa, 'eeeeeeee-0000-4000-8000-0000000000e1'::uuid, false),  -- stray grant into another costumer
      (ua, 'eeeeeeee-0000-4000-8000-0000000000a1'::uuid, true),
      (ua, 'eeeeeeee-0000-4000-8000-0000000000b1'::uuid, false),
      (s,  'eeeeeeee-0000-4000-8000-0000000000e1'::uuid, true),   -- sysadm: any department
      (udel, 'eeeeeeee-0000-4000-8000-0000000000a1'::uuid, false),-- archived user
      (uz, 'eeeeeeee-0000-4000-8000-0000000000f1'::uuid, false)   -- deactivated costumer
    ) as t(c, d, e)
  loop
    perform set_config('request.jwt.claims', json_build_object('sub', caller, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select public.can_access_department(target) into outcome;
    reset role;
    perform pg_temp.record_check(format('can_access_department(%s) as %s', pg_temp.who(target), pg_temp.who(caller)), b::text, outcome);
  end loop;

  -- vehicle_profiles: visible costumer-wide, never another costumer's.
  for caller, n in select * from (values (ua, 3), (aa, 3), (ux, 1), (s, 4), (uz, 0)) as t(c, e) loop
    perform set_config('request.jwt.claims', json_build_object('sub', caller, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*)::text into outcome from public.vehicle_profiles where vehicle_id = any (fixture_vehicles);
    reset role;
    perform pg_temp.record_check(format('vehicle_profiles visible to %s', pg_temp.who(caller)), n::text, outcome);
  end loop;

  -- user_profiles: a user sees only themselves; an admin their costumer's users; sysadm all.
  for caller, n in select * from (values (ua, 1), (ra, 1), (ux, 1), (aa, 4), (s, 7)) as t(c, e) loop
    perform set_config('request.jwt.claims', json_build_object('sub', caller, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*)::text into outcome from public.user_profiles where user_id = any (fixture_users);
    reset role;
    perform pg_temp.record_check(format('user_profiles visible to %s', pg_temp.who(caller)), n::text, outcome);
  end loop;

  -- bookings: visible costumer-wide (availability), never to another costumer.
  for caller, n in select * from (values (ua, 1), (aa, 1), (ux, 0)) as t(c, e) loop
    perform set_config('request.jwt.claims', json_build_object('sub', caller, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*)::text into outcome from public.bookings where vehicle_id = any (fixture_vehicles);
    reset role;
    perform pg_temp.record_check(format('bookings visible to %s', pg_temp.who(caller)), n::text, outcome);
  end loop;

  -- No self-promotion: a user can't change their own role.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.user_profiles set role = 'sysadm' where user_id = ua;
    get diagnostics n = row_count;
    outcome := format('updated %s', n);
    reset role;
  exception
    when insufficient_privilege then outcome := 'refused';
    when others then outcome := 'error: ' || sqlerrm;
  end;
  perform pg_temp.record_check('user sets own role to sysadm', 'refused', outcome);

  -- is_setting_tilladt must not tell anyone another costumer's user's limits
  -- (code review L4, supabase/low_findings_2026_12_27.sql).
  perform set_config('request.jwt.claims', json_build_object('sub', ux, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.is_setting_tilladt('Tillad_ny_reservation', ua, dept_a)::text into outcome;
  reset role;
  perform pg_temp.record_check('is_setting_tilladt about another costumer''s user', 'false', outcome);

  -- Booking inserts. Each case: caller, department, vehicle, user_id, is_guest, expected.
  declare
    r record;
    slot timestamptz := '2030-02-01T00:00:00Z';
  begin
    for r in select * from (values
      ('user in own department A',                     ua, dept_a, va, ua,   false, 'allowed'),
      ('user in department D (not own)',               ua, dept_d, vd, ua,   false, 'refused'),
      ('user in A with a vehicle not in A',            ua, dept_a, vd, ua,   false, 'refused'),
      ('user books for someone else',                  ua, dept_a, va, aa,   false, 'refused'),
      ('user of another costumer into A',              ux, dept_a, va, ux,   false, 'refused'),
      ('admin in granted department B',                aa, dept_b, vb, ua,   false, 'allowed'),
      ('admin in department D (not own)',              aa, dept_d, vd, ua,   false, 'refused'),
      ('admin in another costumer''s department X',    aa, dept_x, vx, null, false, 'refused'),
      ('receptionist drop-in in own department A',     ra, dept_a, va, null, true,  'allowed'),
      ('receptionist non-guest booking',               ra, dept_a, va, ua,   false, 'refused'),
      ('receptionist drop-in in department D',         ra, dept_d, vd, null, true,  'refused'),
      ('archived user in A',                           udel, dept_a, va, udel, false, 'refused'),
      ('sysadm anywhere',                              s,  dept_x, vx, ux,   false, 'allowed')
    ) as t(label, c, d, v, u, g, e)
    loop
      slot := slot + interval '2 hours';
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', r.c, 'role', 'authenticated')::text, true);
        set local role authenticated;
        insert into public.bookings (vehicle_id, department_id, user_id, is_guest, start, "end")
        -- Each case gets its own 1-hour slot, so bookings_no_overlap never fires.
        values (r.v, r.d, r.u, r.g, slot, slot + interval '1 hour');
        outcome := 'allowed';
        reset role;
      exception
        -- 42501 covers both a missing grant and an RLS "new row violates" refusal.
        when insufficient_privilege then outcome := 'refused';
        when others then outcome := 'error: ' || sqlerrm;
      end;
      perform pg_temp.record_check('booking insert: ' || r.label, r.e, outcome);
    end loop;

    -- department_settings: an admin changes only their own departments' settings; a user none.
    for r in select * from (values
      ('admin updates A settings',  aa, dept_a, 1),
      ('admin updates B settings',  aa, dept_b, 1),
      ('admin updates D settings',  aa, dept_d, 0),
      ('admin updates X settings',  aa, dept_x, 0),
      ('user updates A settings',   ua, dept_a, 0)
    ) as t(label, c, d, e)
    loop
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', r.c, 'role', 'authenticated')::text, true);
        set local role authenticated;
        update public.department_settings set value_bool = false where department_id = r.d and name = 'Tillad_ny_reservation';
        get diagnostics n = row_count;
        outcome := n::text;
        reset role;
      exception
        when others then outcome := 'error: ' || sqlerrm;
      end;
      perform pg_temp.record_check('department_settings: ' || r.label, r.e::text, outcome);
    end loop;
  end;
end $$;

select n, check_name, expected, actual, expected = actual as ok from perm_results order by n;

rollback;
