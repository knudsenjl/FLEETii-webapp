-- PRODUCTION ONLY — the read-only login the staging refresh uses
-- (scripts/refresh-staging/, doc/staging-refresh.md). Added 2026-12-22.
--
-- staging_refresh_reader can read every table the refresh copies and
-- nothing else, and can't write at all: it only holds SELECT grants, and
-- every transaction it starts is read-only. It bypasses RLS because the
-- refresh must read all customers' rows, and RLS policies only grant rows
-- to app users.
--
-- How to run: in the Supabase dashboard of the PRODUCTION project, SQL
-- Editor, paste this file, replace CHANGE_ME below with a long random
-- password (24+ characters; letters and digits only keeps the connection
-- string simple), run it, and DON'T save the query with the password in it.
-- The same password then goes into the GitHub secret PROD_DATABASE_URL.
--
-- Supabase no longer grants new tables to anyone automatically, so a table
-- added later must also be granted here (the refresh stops with "permission
-- denied for table ..." until it is).
--
-- To change the password later:  alter role staging_refresh_reader password '...';
-- To remove the login entirely:   drop owned by staging_refresh_reader; drop role staging_refresh_reader;

do $$
declare
  new_password text := 'CHANGE_ME';
begin
  if to_regprocedure('public.fleetii_is_staging_database()') is not null then
    raise exception 'This is the STAGING database. Run this file on production only.';
  end if;
  if new_password = 'CHANGE_ME' or length(new_password) < 24 then
    raise exception 'Replace CHANGE_ME with a random password of at least 24 characters first.';
  end if;
  if exists (select 1 from pg_roles where rolname = 'staging_refresh_reader') then
    execute format('alter role staging_refresh_reader with login bypassrls password %L', new_password);
  else
    execute format('create role staging_refresh_reader with login bypassrls password %L', new_password);
  end if;
end $$;

alter role staging_refresh_reader set default_transaction_read_only = on;
alter role staging_refresh_reader set statement_timeout = 0;

grant usage on schema public, auth to staging_refresh_reader;

grant select on
  public.costumers,
  public.departments,
  public.department_settings,
  public.user_profiles,
  public.user_departments,
  public.user_settings,
  public.vehicle_profiles,
  public.vehicle_departments,
  public.bookings,
  public.booking_guests,
  public.guest_access_log,
  public.costumer_orders,
  public.vehicle_signals_latest,
  public.vehicle_signal_history
to staging_refresh_reader;

grant select on auth.users, auth.identities to staging_refresh_reader;

-- Check: should list the 16 tables above, all SELECT.
select table_schema, table_name, privilege_type
  from information_schema.role_table_grants
 where grantee = 'staging_refresh_reader'
 order by 1, 2;
