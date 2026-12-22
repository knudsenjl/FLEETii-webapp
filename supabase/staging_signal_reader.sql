-- PRODUCTION ONLY — the read-only login staging uses to follow production's
-- live 2hire signals (netlify/functions/staging-signal-sync.mts,
-- doc/staging-refresh.md). Added 2026-12-22.
--
-- staging_signal_reader can read the two signal tables and nothing else, and
-- can't write at all: SELECT grants only, and every transaction it starts is
-- read-only. It bypasses RLS because it reads every customer's cars (the
-- tables' policies only grant rows to app users). It is narrower than
-- staging_refresh_reader on purpose: its password lives in a Netlify
-- environment variable on the staging site.
--
-- How to run: Supabase dashboard of the PRODUCTION project, SQL Editor,
-- paste this file, replace CHANGE_ME with a random password of letters and
-- digits (24+ characters), run it, and don't save the query with the password
-- in it. The same password goes into the staging site's Netlify variable
-- PROD_SIGNALS_DATABASE_URL.
--
-- After setting or changing the password, the connection pooler's FIRST
-- login with it fails (it still holds the old one, then refreshes); the
-- next works. The sync runs every minute, so it sorts itself out.
--
-- To change the password later:  alter role staging_signal_reader password '...';
-- To remove the login entirely:   drop owned by staging_signal_reader; drop role staging_signal_reader;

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
  if exists (select 1 from pg_roles where rolname = 'staging_signal_reader') then
    execute format('alter role staging_signal_reader with login bypassrls password %L', new_password);
  else
    execute format('create role staging_signal_reader with login bypassrls password %L', new_password);
  end if;
end $$;

alter role staging_signal_reader set default_transaction_read_only = on;
alter role staging_signal_reader set statement_timeout = '15s';

grant usage on schema public to staging_signal_reader;
grant select on public.vehicle_signal_history, public.vehicle_signals_latest to staging_signal_reader;

-- Check: should list exactly these two tables, SELECT only.
select table_schema, table_name, privilege_type
  from information_schema.role_table_grants
 where grantee = 'staging_signal_reader'
 order by 1, 2;
