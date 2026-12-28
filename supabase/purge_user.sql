-- Permanently deletes one BLOCKED user (2026-12-28, "Slet" on
-- UserDetailsPage via netlify/functions/purge-user.mts). The flow is:
-- first "Bloker adgang" (delete-user.mts: bans the login, sets
-- user_profiles.deleted_at), then "Slet", which removes the login and every
-- row that belongs only to the user, in ONE transaction: either all of it
-- goes, or nothing does.
--
-- Reservations: bookings.user_id has no ON DELETE action, so a user with
-- reservations can only be deleted together with them. Without
-- p_delete_bookings the function changes nothing and answers
-- 'has_bookings' (the page then asks whether to delete them too); with it,
-- the user's reservations are deleted first, and their drop-in guests and
-- guest log go with them (ON DELETE CASCADE on booking_guests/
-- guest_access_log).
--
-- What is removed: the user's bookings (only when asked), user_settings,
-- user_departments, user_profiles, and the auth.users row (identities,
-- sessions etc. go with it through auth's own cascades).
-- booking_guests.created_by (a drop-in link's creator) is ON DELETE SET
-- NULL, so other users' drop-in history stays.
--
-- Who may call it: only service_role (the Function), which does the
-- permission checks first (_shared/userRemoval.ts). No grant for
-- authenticated or anon.
--
-- Returns jsonb: {"result": "purged" | "not_found" | "not_blocked" |
-- "has_bookings", "bookings": <the user's reservation count>}.
create or replace function public.purge_user(p_user_id uuid, p_delete_bookings boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  blocked_at timestamptz;
  booking_count integer;
begin
  -- Lock the profile row: a booking being inserted for this user at the same
  -- moment needs a key-share lock on it, so it waits for (and then fails on)
  -- this delete instead of slipping in between the count and the delete.
  select deleted_at into blocked_at from public.user_profiles where user_id = p_user_id for update;
  if not found then
    return jsonb_build_object('result', 'not_found', 'bookings', 0);
  end if;
  if blocked_at is null then
    return jsonb_build_object('result', 'not_blocked', 'bookings', 0);
  end if;

  select count(*) into booking_count from public.bookings where user_id = p_user_id;
  if booking_count > 0 and not p_delete_bookings then
    return jsonb_build_object('result', 'has_bookings', 'bookings', booking_count);
  end if;

  delete from public.bookings where user_id = p_user_id;
  delete from public.user_settings where user_id = p_user_id;
  delete from public.user_departments where user_id = p_user_id;
  delete from public.user_profiles where user_id = p_user_id;
  delete from auth.users where id = p_user_id;
  return jsonb_build_object('result', 'purged', 'bookings', booking_count);
end
$$;

revoke execute on function public.purge_user(uuid, boolean) from public, anon, authenticated;
grant execute on function public.purge_user(uuid, boolean) to service_role;
