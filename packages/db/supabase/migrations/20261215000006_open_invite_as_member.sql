-- =============================================================================
-- Invite links, PR 4/5 review fix — "Already joined? Open the list" (ARCHITECTURE.md
-- #56). A READ-ONLY function: it never joins anyone and never uses a link up.
--
-- The invite page offers that button when the link reads as no longer valid
-- (used, expired, cancelled…), for someone who may already be on the list. It
-- must work ONLY for a member. join_invite_link cannot serve it: for a
-- non-member on a link that is (or becomes) valid, it JOINS. This function
-- answers the member and refuses everyone else, with ONE answer
-- (`invite_invalid`) whatever the reason — unknown code, cancelled, expired,
-- used, inviter without the right, or simply not a member — so it tells a
-- non-member nothing about the link.
--
-- No table, no write, no policy change; none of #41's objects is altered.
-- =============================================================================

create or replace function public.open_invite_as_member(p_code text)
returns table (org_id uuid, target_id uuid, tool_key text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_link public.invite_links;
  v_tool text;
begin
  if v_uid is null then
    raise exception 'invite_not_authenticated' using errcode = 'insufficient_privilege';
  end if;

  select * into v_link from public.invite_links l where l.code = p_code;
  if v_link.id is not null then
    select d.key into v_tool from public.app_definitions d where d.id = v_link.definition_id;
  end if;

  -- EXACTLY the checks join_invite_link runs before its "already an active
  -- member" answer (20261215000004, section 5): the link exists; its org is
  -- alive, still standalone, of the tool's kind (shopping_list); the tool is
  -- still installed there; the target is still there. Then: the caller is an
  -- ACTIVE member of that org. Anything else: the one answer.
  if v_link.id is null
     or not private.org_is_active(v_link.org_id)
     or not private.invite_org_is_standalone(v_link.org_id)
     or not private.invite_org_kind_ok(v_tool, v_link.org_id)
     or not private.invite_tool_installed(v_link.definition_id, v_link.org_id)
     or not private.invite_target_ok(v_tool, v_link.org_id, v_link.target_id)
     or not exists (
       select 1 from public.memberships m
       where m.user_id = v_uid
         and m.organization_id = v_link.org_id
         and m.deleted_at is null
     ) then
    raise exception 'invite_invalid' using errcode = 'no_data_found';
  end if;

  return query select v_link.org_id, v_link.target_id, v_tool;
end;
$$;

comment on function public.open_invite_as_member(text) is 'Read-only: where an invite link leads, ONLY for a caller who is already an active member of its org (the invite page''s "already joined" button). Never joins, never uses a link. One refusal, invite_invalid, for every other case. ARCHITECTURE.md #56.';

revoke all on function public.open_invite_as_member(text) from public, anon;
grant execute on function public.open_invite_as_member(text) to authenticated;
