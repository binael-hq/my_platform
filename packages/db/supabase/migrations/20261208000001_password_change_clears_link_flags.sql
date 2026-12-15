-- =============================================================================
-- Migration: a password change — by ANY path — ends the "no password yet" era
-- =============================================================================
--
-- ARCHITECTURE.md #42 / #44. A staff or candidate account created by the app
-- carries two app_metadata flags until its owner chooses a password:
--   cortex_pending_password_org  — a manager/recruiter may mint login links;
--   cortex_must_set_password     — every app entry goes to /set-password.
-- The app clears both in its own set-password flows (lib/pending-password-server.ts).
--
-- THE GAP THIS CLOSES: a signed-in user (they are, right after the first-login
-- link) can change their password DIRECTLY against GoTrue — `PUT /auth/v1/user`
-- with the public key and their own JWT — bypassing the app. The flags then
-- survive, and a manager could keep minting links (= password resets) for an
-- account whose owner already has a password.
--
-- THE FIX: a BEFORE UPDATE trigger on auth.users. When `encrypted_password`
-- actually changes (IS DISTINCT FROM — an UPDATE that re-sends the same hash is
-- not a change), both flag keys are removed from `raw_app_meta_data` in the SAME
-- row write. No other key is touched — notably `cortex_candidate_record` (the
-- candidate binding) stays.
--
-- WHY THIS IS SAFE FOR THE APP'S OWN FLOWS:
--   - account creation is an INSERT (the trigger is UPDATE-only), and the flags
--     are stamped by a later app_metadata-only update (no password change);
--   - /set-password and My account already clear the links flag first; this
--     trigger then clears must-set as the password lands, and the app's own
--     "clear must-set after save" step becomes a harmless no-op;
--   - GoTrue's `same_password` refusal writes nothing, so nothing fires.
--
-- KNOWN LIMIT — NEVER COMBINE A PASSWORD WITH app_metadata IN ONE GoTrue CALL:
-- GoTrue writes the password with a narrow UPDATE (this trigger fires and drops
-- the flags) and may then write raw_app_meta_data again from its in-memory copy
-- of the user, which still holds them — putting the flags back. That happens for
-- `admin.updateUserById(id, { password, app_metadata })` and for `PUT /user` with
-- a password AND a new email when email confirmation is off. No code does the
-- first. The second needs email confirmations off (the local config.toml has
-- them off; check the hosted project) AND the account owner choosing to send both
-- in one raw API call — they would only keep their own manager able to reset
-- them. So "any path" means every path that changes only the password, and any
-- future "reset + flag" in the app must be two calls.
--
-- SECURITY DEFINER + empty search_path, like every private.* guard here. The
-- function only edits NEW; it reads no table. Triggers on auth.users are the
-- supported Supabase pattern (cf. the classic on_auth_user_created trigger).
-- =============================================================================

create or replace function private.clear_link_flags_on_password_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    new.raw_app_meta_data := coalesce(new.raw_app_meta_data, '{}'::jsonb)
      - 'cortex_pending_password_org'
      - 'cortex_must_set_password';
  end if;
  return new;
end;
$$;

comment on function private.clear_link_flags_on_password_change() is
  'BEFORE UPDATE on auth.users: when encrypted_password changes (any path, incl. a direct GoTrue PUT /user), drop the app_metadata keys cortex_pending_password_org and cortex_must_set_password so no first-login link can be minted for an account that has a password (ARCHITECTURE.md #42/#44). Touches no other key.';

-- Invoked by the trigger only, never called directly.
revoke all on function private.clear_link_flags_on_password_change() from public;

drop trigger if exists clear_link_flags_on_password_change on auth.users;

create trigger clear_link_flags_on_password_change
  before update on auth.users
  for each row
  execute function private.clear_link_flags_on_password_change();
