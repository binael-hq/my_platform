-- =============================================================================
-- Migration: never keep an invite code (/i/<code>) in public.ai_log
-- =============================================================================
--
-- ARCHITECTURE.md #54. Same idea as 20261208000003 (login links): a secret
-- that lets someone in must not sit in a long-lived audit table.
--
-- Two parts:
--   1. A BEFORE INSERT OR UPDATE trigger on ai_log. At EVERY depth of `input`
--      and `result`: any field whose name contains "code" becomes
--      "[redacted]", and `/i/<code>` or `%2Fi%2F<code>` inside any string
--      becomes `/i/[redacted]` (`%2Fi%2F[redacted]`), and any free-standing
--      32-character code-shaped string becomes `[redacted]`. It runs in the
--      database, so it also covers an intent that forgets `redactInLog`
--      (the PR 4 intents must still set it — this is the second lock).
--   2. NO fix of rows already stored (unlike 20261208000003): no real invite
--      link has been made yet, so there is nothing to hide, and rewriting
--      existing audit rows would change real data for good. Only new and
--      updated rows pass through the trigger.
-- =============================================================================

-- Walks the whole value, at every depth:
--   * an object key whose name contains "code" (any case: inviteCode,
--     invite_code, joinCode, code, …) → its value becomes "[redacted]";
--   * inside every string, `/i/<code>` and its URL-encoded form
--     `%2Fi%2F<code>` (any case) → `/i/[redacted]` / `%2Fi%2F[redacted]`;
--   * inside every string, any free-standing run of exactly 32 characters of
--     the code alphabet [A-Za-z0-9_-] → `[redacted]` (a bare code anywhere).
--     It also hides other 32-character tokens (e.g. a 32-hex hash); a dashed
--     uuid (36 characters) is not touched.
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
          regexp_replace(
            regexp_replace(p #>> '{}', '/i/[A-Za-z0-9_-]{32}', '/i/[redacted]', 'g'),
            '(%2F)i(%2F)[A-Za-z0-9_-]{32}', '\1i\2[redacted]', 'gi'),
          -- Any free-standing run of exactly 32 code characters (not part of
          -- a longer run): a bare code pasted into any text.
          '(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32}(?![A-Za-z0-9_-])', '[redacted]', 'g'));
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
