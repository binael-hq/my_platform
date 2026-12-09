-- =============================================================================
-- Migration: a recruiter cannot steer public.candidates.candidate_user_id
-- =============================================================================
--
-- ARCHITECTURE.md #44. `candidate_user_id` links a candidate RECORD to the
-- candidate's login ACCOUNT. 20260723000007 called it "not security-load-bearing",
-- but the app now reads it for two privileged things: a recruiter's "send again"
-- (a login link = a password reset) and the questionnaire answers shown on the
-- card. The row's RLS UPDATE policy gates ROWS, not columns, so today any
-- recruiter can write this column directly through PostgREST and point a record
-- at any account. The app already refuses to mint a link for an account that is
-- not bound to the record (app_metadata.cortex_candidate_record — written only by
-- the service role); this guard closes the column itself.
--
-- THE RULE, for the API roles `authenticated` / `anon` (read from the request's
-- JWT claims, like auth.uid()):
--   INSERT: candidate_user_id must be NULL. (The invite never inserts with it.)
--   UPDATE: the column may change ONLY from NULL to an account whose
--           app_metadata.cortex_candidate_record equals THIS row's id — exactly
--           the invite's commit step (inviteCandidateCore (e), which runs on the
--           recruiter's own RLS client AFTER the service role bound the account
--           at (d.6)). No re-pointing, no clearing.
-- Every other caller passes unchanged: service_role, and direct DB work with no
-- request claims (migrations, the FK's ON DELETE SET NULL when an account is
-- deleted through the admin API).
--
-- Re-sending the SAME value (IS NOT DISTINCT FROM) is never a change, so an ORM
-- that writes every column is not broken.
--
-- SECURITY DEFINER (it must read auth.users) + empty search_path.
-- =============================================================================

create or replace function private.guard_candidate_user_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claims text := current_setting('request.jwt.claims', true);
  v_role   text := case
                     when v_claims is null or v_claims = '' then null
                     else (v_claims::jsonb ->> 'role')
                   end;
begin
  if v_role is null or v_role not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.candidate_user_id is not null then
      raise exception 'candidate_user_id cannot be set on insert'
        using errcode = 'insufficient_privilege',
              hint = 'The link to a login account is written only by the candidate invite.';
    end if;
    return new;
  end if;

  -- UPDATE
  if new.candidate_user_id is not distinct from old.candidate_user_id then
    return new;
  end if;

  if old.candidate_user_id is not null then
    raise exception 'candidate_user_id cannot be changed once set'
      using errcode = 'insufficient_privilege',
            hint = 'A candidate record stays linked to the account its invite created.';
  end if;

  if new.candidate_user_id is null or not exists (
    select 1
    from auth.users u
    where u.id = new.candidate_user_id
      and u.raw_app_meta_data ->> 'cortex_candidate_record' = new.id::text
  ) then
    raise exception 'candidate_user_id may only link the account bound to this record'
      using errcode = 'insufficient_privilege',
            hint = 'Only the invite links a record, to the account it created for that record.';
  end if;

  return new;
end;
$$;

comment on function private.guard_candidate_user_id() is
  'BEFORE INSERT/UPDATE on public.candidates: for API roles (authenticated/anon), candidate_user_id may only go NULL -> the account whose app_metadata.cortex_candidate_record = this row id (the invite commit). No insert with a value, no re-pointing, no clearing. service_role and claim-less DB work pass. ARCHITECTURE.md #44.';

revoke all on function private.guard_candidate_user_id() from public;

drop trigger if exists candidates_guard_candidate_user_id on public.candidates;

create trigger candidates_guard_candidate_user_id
  before insert or update on public.candidates
  for each row
  execute function private.guard_candidate_user_id();
