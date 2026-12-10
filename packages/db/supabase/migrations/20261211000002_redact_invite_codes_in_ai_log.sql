-- =============================================================================
-- Migration: never keep an invite code (/i/<code>) in public.ai_log
-- =============================================================================
--
-- ARCHITECTURE.md #52. Same idea as 20261208000003 (login links): a secret
-- that lets someone in must not sit in a long-lived audit table.
--
-- Two parts:
--   1. A BEFORE INSERT OR UPDATE trigger on ai_log. At EVERY depth of `input`
--      and `result`: any field whose name contains "code" becomes
--      "[redacted]", and `/i/<code>` or `%2Fi%2F<code>` inside any string
--      becomes `/i/[redacted]` (`%2Fi%2F[redacted]`). It runs in the
--      database, so it also covers an intent that forgets `redactInLog`
--      (the PR 4 intents must still set it — this is the second lock).
--   2. A one-off data fix for rows already stored, like 20261208000003: only
--      rows the rule would change are touched; user_id, org_id and created_at
--      stay. Idempotent.
-- =============================================================================

-- Walks the whole value, at every depth:
--   * an object key whose name contains "code" (any case: inviteCode,
--     invite_code, joinCode, code, …) → its value becomes "[redacted]";
--   * inside every string, `/i/<code>` and its URL-encoded form
--     `%2Fi%2F<code>` (any case) → `/i/[redacted]` / `%2Fi%2F[redacted]`.
-- Broad on purpose (accepted in review): an unrelated "postal_code" is hidden
-- too. A secret in the log costs more than a lost field.
create or replace function private.redact_invite_codes(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if p is null then
    return null;
  end if;

  case jsonb_typeof(p)
    when 'object' then
      select coalesce(
               jsonb_object_agg(
                 e.key,
                 case when e.key ~* 'code' then '"[redacted]"'::jsonb
                      else private.redact_invite_codes(e.value)
                 end),
               '{}'::jsonb)
        into v_out
      from jsonb_each(p) e;
      return v_out;
    when 'array' then
      select coalesce(jsonb_agg(private.redact_invite_codes(e.value) order by e.ord), '[]'::jsonb)
        into v_out
      from jsonb_array_elements(p) with ordinality as e(value, ord);
      return v_out;
    when 'string' then
      return to_jsonb(
        regexp_replace(
          regexp_replace(p #>> '{}', '/i/[A-Za-z0-9_-]{32}', '/i/[redacted]', 'g'),
          '(%2F)i(%2F)[A-Za-z0-9_-]{32}', '\1i\2[redacted]', 'gi'));
    else
      return p;
  end case;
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
  input is distinct from private.redact_invite_codes(input)
  or result is distinct from private.redact_invite_codes(result);
