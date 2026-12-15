-- =============================================================================
-- Migration: Hide a member's email (and so a phone worker's phone) from co-members
-- =============================================================================
--
-- THE HOLE
--   20260605000002 gave `authenticated` table-wide SELECT on public.users, and the
--   row policy "users can read self and co-members" lets any member read the rows
--   of everyone who shares an org with them (private.auth_user_shares_org_with —
--   that includes a shared shopping list or training plan). Table-wide SELECT means
--   the EMAIL column too. A phone worker's internal address is built from the phone
--   (9725XXXXXXXX@staff.binael.co), so any co-member could read phones as well —
--   straight from PostgREST with their own token, whatever the screens show.
--
-- THE FIX
--   1. Column privileges. `authenticated` keeps SELECT on the columns a co-member
--      may see (id, display_name, avatar_path, created_at) and loses it on `email`.
--      The row policy is untouched, so WHICH rows are visible does not change, only
--      which columns. A request that names email — or `select=*`, which expands to
--      every column — now fails with "permission denied". `anon` never had a row
--      to read (no anon policy); its table-level SELECT goes too, for clarity.
--      A user's own email is read from the auth session (auth.getUser), never from
--      this table, so nobody loses their own address.
--      UPDATE grants (display_name, avatar_path — 20261020000001/2) are unchanged;
--      their `.update(...).eq("id", …).select("id")` needs SELECT on id only.
--
--   2. public.get_org_member_contacts(org) — the ONE way a client reads members'
--      emails. SECURITY DEFINER, so it can read the column; it returns rows only
--      when the caller holds an is_admin role in an active membership of THAT org
--      (the same rule as the app's ctx.isAdmin), and only that org's active
--      members. Anyone else gets an empty result, never an error that tells them
--      something. No ancestor/child inheritance: a manager sees their own business.
--
--   service_role (the server's privileged client, the platform admin tool) is not
--   affected: it bypasses RLS and keeps its own grants.
--
-- Rollback (if ever needed):
--   grant select on public.users to authenticated;
--   drop function public.get_org_member_contacts(uuid);
-- =============================================================================

-- 1. Column-level read access ----------------------------------------------------
revoke select on public.users from anon, authenticated;
grant select (id, display_name, avatar_path, created_at) on public.users to authenticated;

-- 2. Emails for the org's admin only -------------------------------------------
create or replace function public.get_org_member_contacts(p_org_id uuid)
returns table (user_id uuid, email text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, u.email
  from public.memberships m
  join public.users u on u.id = m.user_id
  where m.organization_id = p_org_id
    and m.deleted_at is null
    and exists (
      select 1
      from public.memberships me
      join public.organizations o on o.id = me.organization_id
      join public.membership_roles mr on mr.membership_id = me.id
      join public.roles r on r.id = mr.role_id
      where me.user_id = (select auth.uid())
        and me.organization_id = p_org_id
        and me.deleted_at is null
        and o.deleted_at is null
        and r.is_admin
    );
$$;

comment on function public.get_org_member_contacts(uuid) is
  'Emails of an org''s active members — only for a caller holding an is_admin role in that org; empty for anyone else. The only client path to public.users.email (column SELECT is revoked). ARCHITECTURE.md #60.';

revoke all on function public.get_org_member_contacts(uuid) from public, anon;
grant execute on function public.get_org_member_contacts(uuid) to authenticated;
