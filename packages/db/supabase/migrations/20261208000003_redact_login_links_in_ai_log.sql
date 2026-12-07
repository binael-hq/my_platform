-- =============================================================================
-- Migration: hide the login links already stored in public.ai_log
-- =============================================================================
--
-- ARCHITECTURE.md #44. Since that PR the data-layer stores "[redacted]" in place
-- of an intent's `redactInLog` keys (staff.issue_login_link and
-- candidates.invite redact `link`). Rows written BEFORE it still hold the real
-- one-time login links. The tokens are single-use and expire (1 hour by default),
-- and GoTrue keeps one recovery token per user, so they are almost certainly dead
-- — but a login link must not sit in a long-lived audit table at all.
--
-- ONE-OFF DATA FIX, no schema change. Replaces the value of the `link` key with
-- "[redacted]" in `result` and `input`, for:
--   - the two intents that return a link, and
--   - ANY row whose result/input text contains a recovery token (`token_hash=`),
--     as a safety net.
-- Only object-typed jsonb is touched; the row count, every other key, user_id,
-- org_id and created_at are unchanged. Idempotent: already-redacted rows are
-- skipped, so re-running changes nothing.
-- =============================================================================

update public.ai_log
set
  result = case
             when jsonb_typeof(result) = 'object' and result ? 'link'
               then jsonb_set(result, '{link}', '"[redacted]"'::jsonb)
             else result
           end,
  input = case
            when jsonb_typeof(input) = 'object' and input ? 'link'
              then jsonb_set(input, '{link}', '"[redacted]"'::jsonb)
            else input
          end
where
  (
    intent in ('staff.issue_login_link', 'candidates.invite')
    or coalesce(result::text, '') like '%token_hash=%'
    or coalesce(input::text, '') like '%token_hash=%'
  )
  and (
    (jsonb_typeof(result) = 'object' and result ? 'link' and result ->> 'link' is distinct from '[redacted]')
    or (jsonb_typeof(input) = 'object' and input ? 'link' and input ->> 'link' is distinct from '[redacted]')
  );
