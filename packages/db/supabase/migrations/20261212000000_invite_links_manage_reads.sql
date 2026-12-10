-- =============================================================================
-- Invite links, PR 5/5 — two READ functions for the shopping tool's sharing
-- screens (ARCHITECTURE.md #57). No table, no write, no policy change, and none
-- of #41's objects (20261211000001) is altered.
--
--   list_open_invite_links(org)  — the org's links that can still be used, for
--                                  "Open links" (with "Cancel"). members.manage
--                                  in THAT org only, like revoke_invite_link.
--   get_org_member_names(org)    — the org's active members: display name, are
--                                  they a manager, is it me. Any ACTIVE member
--                                  of the org; never an email.
--
-- Why functions: `invite_links` has no grants at all (#41), so the open links
-- can only be read through a definer function; and the member list needs "is a
-- manager" for OTHER people, which #41's private.user_has_permission answers.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. list_open_invite_links
-- -----------------------------------------------------------------------------
create or replace function public.list_open_invite_links(p_org_id uuid)
returns table (code text, expires_at timestamptz, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'invite_not_authenticated' using errcode = 'insufficient_privilege';
  end if;
  if not private.auth_user_has_permission(p_org_id, 'members.manage') then
    raise exception 'invite_not_allowed' using errcode = 'insufficient_privilege';
  end if;

  -- "Open" = the same three link rules the cap in create_invite_link counts.
  return query
    select l.code, l.expires_at, l.created_at
    from public.invite_links l
    where l.org_id = p_org_id
      and l.revoked_at is null
      and l.expires_at > now()
      and l.uses < l.max_uses
    order by l.created_at desc;
end;
$$;

comment on function public.list_open_invite_links(uuid) is 'The org''s invite links that can still be used (not revoked, not expired, not used up). Only for a holder of members.manage in that org. ARCHITECTURE.md #57.';

revoke all on function public.list_open_invite_links(uuid) from public, anon;
grant execute on function public.list_open_invite_links(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. get_org_member_names
-- -----------------------------------------------------------------------------
create or replace function public.get_org_member_names(p_org_id uuid)
returns table (user_id uuid, display_name text, is_manager boolean, is_self boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'member_not_authenticated' using errcode = 'insufficient_privilege';
  end if;
  -- An ACTIVE member of an active org. A removed member (soft-deleted
  -- membership) gets the same answer as a stranger.
  if not private.org_is_active(p_org_id)
     or not exists (
       select 1 from public.memberships m
       where m.organization_id = p_org_id and m.user_id = v_uid and m.deleted_at is null
     ) then
    raise exception 'member_not_allowed' using errcode = 'insufficient_privilege';
  end if;

  return query
    select
      m.user_id,
      u.display_name,
      private.user_has_permission(m.user_id, p_org_id, 'members.manage'),
      m.user_id = v_uid
    from public.memberships m
    left join public.users u on u.id = m.user_id
    where m.organization_id = p_org_id
      and m.deleted_at is null
    order by m.created_at;
end;
$$;

comment on function public.get_org_member_names(uuid) is 'The org''s active members: display name (never an email), whether each holds members.manage, and which row is the caller. Only for an active member of that org. ARCHITECTURE.md #57.';

revoke all on function public.get_org_member_names(uuid) from public, anon;
grant execute on function public.get_org_member_names(uuid) to authenticated;
