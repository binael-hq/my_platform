-- =============================================================================
-- Migration: never keep an invite code (/i/<code>) in public.ai_log
-- =============================================================================
--
-- ARCHITECTURE.md #52. Same idea as 20261208000003 (login links): a secret
-- that lets someone in must not sit in a long-lived audit table.
--
-- Two parts:
--   1. A BEFORE INSERT OR UPDATE trigger on ai_log. Any `/i/<32 code chars>` in
--      `input` or `result` becomes `/i/[redacted]`, and a top-level
--      `inviteCode` / `invite_code` key becomes "[redacted]". It runs in the
--      database, so it also covers an intent that forgets `redactInLog`
--      (the PR 4 intents must still set it — this is the second lock).
--   2. A one-off data fix for rows already stored, exactly like
--      20261208000003: only object/array jsonb with a match is touched; every
--      other key, user_id, org_id and created_at stay. Idempotent. Today there
--      are no such rows (no intent returns a code yet), so it changes nothing.
-- =============================================================================

create or replace function private.redact_invite_codes(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v jsonb := p;
begin
  if v is null then
    return null;
  end if;

  -- /i/<code> anywhere, at any depth. The replacement has no quote or
  -- backslash, so the text stays valid JSON.
  if v::text ~ '/i/[A-Za-z0-9_-]{32}' then
    v := regexp_replace(v::text, '/i/[A-Za-z0-9_-]{32}', '/i/[redacted]', 'g')::jsonb;
  end if;

  if jsonb_typeof(v) = 'object' then
    if v ? 'inviteCode' and v ->> 'inviteCode' is distinct from '[redacted]' then
      v := jsonb_set(v, '{inviteCode}', '"[redacted]"'::jsonb);
    end if;
    if v ? 'invite_code' and v ->> 'invite_code' is distinct from '[redacted]' then
      v := jsonb_set(v, '{invite_code}', '"[redacted]"'::jsonb);
    end if;
  end if;

  return v;
end;
$$;

revoke all on function private.redact_invite_codes(jsonb) from public;

create or replace function private.ai_log_redact_invite_codes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.input  := private.redact_invite_codes(new.input);
  new.result := private.redact_invite_codes(new.result);
  return new;
end;
$$;

revoke all on function private.ai_log_redact_invite_codes() from public;

create trigger ai_log_redact_invite_codes
  before insert or update of input, result on public.ai_log
  for each row
  execute function private.ai_log_redact_invite_codes();

-- One-off fix of stored rows (idempotent; the trigger above runs on it too).
update public.ai_log
set
  input  = private.redact_invite_codes(input),
  result = private.redact_invite_codes(result)
where
  coalesce(input::text, '')  ~ '/i/[A-Za-z0-9_-]{32}|"invite_?[cC]ode"'
  or coalesce(result::text, '') ~ '/i/[A-Za-z0-9_-]{32}|"invite_?[cC]ode"';
