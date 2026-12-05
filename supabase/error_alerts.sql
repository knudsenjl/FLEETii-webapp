-- Error alerts to support (2026-12-05): throttle state for
-- netlify/functions/_shared/errorReport.ts.
--
-- When something goes wrong inside FLEETii (a mail that can't be sent, a
-- Function returning 500, a crash in the browser), reportError() emails
-- SUPPORT_ALERT_EMAIL. Netlify Functions keep no memory between calls, so
-- "at most one email per error type per hour" needs this small table: one
-- row per error type (fingerprint), remembering when its last email went out
-- and how many identical errors were swallowed since.
--
-- Only the service role (Netlify Functions) touches it: RLS on, no policies,
-- no grants for authenticated/anon (CLAUDE.md "New tables need explicit
-- grants").
--
-- Run in the Supabase SQL editor (staging first, then production). Safe to
-- re-run.

create table if not exists public.error_alerts (
  -- source + normalised message (digits/UUIDs stripped), see errorReport.ts's fingerprintFor().
  fingerprint text primary key,
  -- When the last alert email for this fingerprint was allowed out.
  last_sent_at timestamptz not null default now(),
  -- Errors of this type since last_sent_at that did NOT get their own email.
  suppressed_count integer not null default 0,
  -- The newest message seen for this fingerprint (for looking at the table by hand).
  last_message text,
  updated_at timestamptz not null default now()
);

alter table public.error_alerts enable row level security;

revoke all on public.error_alerts from public, anon, authenticated;
grant select, insert, update, delete on public.error_alerts to service_role;

-- Atomically decides whether an alert for `p_fingerprint` may be emailed now.
--   * No row yet, or the last email is older than p_window: (re)stamps
--     last_sent_at, resets the counter and returns send = true plus how many
--     were suppressed in the previous window (for the email's text).
--   * Otherwise: counts this one as suppressed and returns send = false.
-- The single INSERT … ON CONFLICT statement makes two simultaneous calls
-- agree: only one of them gets send = true.
create or replace function public.claim_error_alert(
  p_fingerprint text,
  p_message text,
  p_window interval default interval '1 hour'
)
returns table (send boolean, suppressed integer)
language plpgsql
set search_path = public
as $$
declare
  previous_sent timestamptz;
  previous_suppressed integer;
begin
  select e.last_sent_at, e.suppressed_count
    into previous_sent, previous_suppressed
    from public.error_alerts e
   where e.fingerprint = p_fingerprint;

  insert into public.error_alerts as e (fingerprint, last_sent_at, suppressed_count, last_message, updated_at)
  values (p_fingerprint, now(), 0, left(p_message, 2000), now())
  on conflict (fingerprint) do update
    set last_sent_at = case when e.last_sent_at < now() - p_window then now() else e.last_sent_at end,
        suppressed_count = case when e.last_sent_at < now() - p_window then 0 else e.suppressed_count + 1 end,
        last_message = excluded.last_message,
        updated_at = now()
  returning (e.suppressed_count = 0 and e.last_sent_at = now()) into send;

  suppressed := case when send then coalesce(previous_suppressed, 0) else 0 end;
  return next;
end;
$$;

-- Service role only.
revoke all on function public.claim_error_alert(text, text, interval) from public, anon, authenticated;
grant execute on function public.claim_error_alert(text, text, interval) to service_role;

-- A shared budget: true for the first p_limit calls per p_window for
-- `p_key`, false after that until the window has passed. Used as the global
-- cap on browser reports (report-client-error.mts), which anyone can send.
-- Reuses error_alerts: last_sent_at = start of the current window,
-- suppressed_count = calls counted in it.
create or replace function public.claim_error_budget(
  p_key text,
  p_limit integer,
  p_window interval default interval '1 hour'
)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  used integer;
begin
  insert into public.error_alerts as e (fingerprint, last_sent_at, suppressed_count, last_message, updated_at)
  values (p_key, now(), 1, 'budget', now())
  on conflict (fingerprint) do update
    set last_sent_at = case when e.last_sent_at < now() - p_window then now() else e.last_sent_at end,
        suppressed_count = case when e.last_sent_at < now() - p_window then 1 else e.suppressed_count + 1 end,
        updated_at = now()
  returning e.suppressed_count into used;
  return used <= p_limit;
end;
$$;

revoke all on function public.claim_error_budget(text, integer, interval) from public, anon, authenticated;
grant execute on function public.claim_error_budget(text, integer, interval) to service_role;

-- ---------------------------------------------------------------------------
-- Verification (run after applying):
--   select public.claim_error_budget('test:budget', 2);  -- true
--   select public.claim_error_budget('test:budget', 2);  -- true
--   select public.claim_error_budget('test:budget', 2);  -- false
--   delete from public.error_alerts where fingerprint = 'test:budget';
--   select * from public.claim_error_alert('test:verify', 'hello');  -- send = true,  suppressed = 0
--   select * from public.claim_error_alert('test:verify', 'hello');  -- send = false, suppressed = 0
--   select suppressed_count from public.error_alerts where fingerprint = 'test:verify'; -- 1
--   delete from public.error_alerts where fingerprint = 'test:verify';
--   select grantee, privilege_type from information_schema.role_table_grants
--    where table_schema = 'public' and table_name = 'error_alerts' order by 1, 2;  -- service_role only
--   select has_function_privilege('authenticated', 'public.claim_error_alert(text, text, interval)', 'execute'); -- false
