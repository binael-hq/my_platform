-- =============================================================================
-- Invite links, PR 5/5 — the functions behind the shopping tool's sharing
-- screens (ARCHITECTURE.md #57). No table, no policy change, and none of #41's
-- objects (20261211000001) is altered.
--
--   list_open_invite_links(org)   — READ. The org's links that can still be
--                                   used: id and times, NEVER the code.
--                                   members.manage in THAT org only.
--   revoke_invite_link_by_id(id)  — cancel one link by its id (the screen never
--                                   holds a code). Same rule as #41's
--                                   revoke_invite_link.
--   get_org_member_names(org)     — READ. The org's active members: display
--                                   name, manager or not, is it me. Any ACTIVE
--                                   member; never an email. (Members can read
--                                   their co-members anyway, through RLS.)
--   leave_list_org(org)           — a member who is NOT a manager leaves a
--                                   shopping_list org, while someone else stays
--                                   in it. Allowed even when it is their only
--                                   org (someone who came by an invite link).
--
-- Why functions: `invite_links` has no grants at all (#41), so the open links
-- can only be read through a definer function; and the member list needs "is a
-- manager" for OTHER people, which #41's private.user_has_permission answers.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. list_open_invite_links
-- -----------------------------------------------------------------------------
create or replace function public.list_open_invite_links(p_org_id uuid)
returns table (id uuid, expires_at timestamptz, created_at timestamptz)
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
    select l.id, l.expires_at, l.created_at
    from public.invite_links l
    where l.org_id = p_org_id
      and l.revoked_at is null
      and l.expires_at > now()
      and l.uses < l.max_uses
    order by l.created_at desc;
end;
$$;

comment on function public.list_open_invite_links(uuid) is 'The org''s invite links that can still be used (not revoked, not expired, not used up): id and times, never the code. Only for a holder of members.manage in that org. ARCHITECTURE.md #57.';

revoke all on function public.list_open_invite_links(uuid) from public, anon;
grant execute on function public.list_open_invite_links(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 1b. revoke_invite_link_by_id — #41's revoke_invite_link, by id
-- -----------------------------------------------------------------------------
create or replace function public.revoke_invite_link_by_id(p_link_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_link public.invite_links;
begin
  if auth.uid() is null then
    raise exception 'invite_not_authenticated' using errcode = 'insufficient_privilege';
  end if;

  select * into v_link from public.invite_links l where l.id = p_link_id for update;

  -- Unknown link and "not yours to revoke" give the same answer.
  if v_link.id is null
     or not private.auth_user_has_permission(v_link.org_id, 'members.manage') then
    raise exception 'invite_not_allowed' using errcode = 'insufficient_privilege';
  end if;

  update public.invite_links l
  set revoked_at = coalesce(l.revoked_at, now())
  where l.id = v_link.id;
end;
$$;

comment on function public.revoke_invite_link_by_id(uuid) is 'Cancel one invite link by its id (members.manage in the link''s org). The same rule as revoke_invite_link (20261211000001), for screens that never hold the code. ARCHITECTURE.md #57.';

revoke all on function public.revoke_invite_link_by_id(uuid) from public, anon;
grant execute on function public.revoke_invite_link_by_id(uuid) to authenticated;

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

-- -----------------------------------------------------------------------------
-- 3. leave_list_org — leave a shopping list
-- -----------------------------------------------------------------------------
-- The general leave (@platform/auth leaveOrganizationForCurrentUser) refuses
-- your LAST org; someone who came by an invite link may have no other, and must
-- still be able to leave a list. This one is only for a shopping_list org, and
-- never leaves a list without members: a manager does not leave (they remove
-- the others, then delete the list), and the last member does not leave.
-- Same effect as remove_org_member (#41): the membership is soft-deleted (roles
-- stay; a return by link wipes them) and the person's tool installs there go.
create or replace function public.leave_list_org(p_org_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'leave_not_authenticated' using errcode = 'insufficient_privilege';
  end if;

  -- A member first: a stranger never gets to lock anything in this org.
  if not exists (
    select 1 from public.memberships m
    where m.organization_id = p_org_id and m.user_id = v_uid and m.deleted_at is null
  ) or not private.org_is_active(p_org_id) then
    raise exception 'leave_not_member' using errcode = 'insufficient_privilege';
  end if;

  -- Then lock the org's membership rows, so two leaves cannot both see "one
  -- other"; the checks below run under that lock.
  perform 1 from public.memberships m
  where m.organization_id = p_org_id and m.deleted_at is null
  for update;
  if not exists (
    select 1 from public.organizations o where o.id = p_org_id and o.kind = 'shopping_list'
  ) then
    raise exception 'leave_not_list' using errcode = 'check_violation';
  end if;
  if private.auth_user_has_permission(p_org_id, 'members.manage') then
    raise exception 'leave_manager' using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from public.memberships m
    where m.organization_id = p_org_id and m.user_id <> v_uid and m.deleted_at is null
  ) then
    raise exception 'leave_sole_member' using errcode = 'check_violation';
  end if;

  update public.memberships m
  set deleted_at = now()
  where m.organization_id = p_org_id and m.user_id = v_uid and m.deleted_at is null;

  delete from public.app_instances ai
  where ai.org_id = p_org_id and ai.owner_id = v_uid;
end;
$$;

comment on function public.leave_list_org(uuid) is 'Leave a shopping_list org: an active member who does not hold members.manage, while another active member stays. Allowed even when it is the caller''s only org. Soft-deletes the membership and drops the caller''s tool installs there. ARCHITECTURE.md #57.';

revoke all on function public.leave_list_org(uuid) from public, anon;
grant execute on function public.leave_list_org(uuid) to authenticated;
