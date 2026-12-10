-- =============================================================================
-- Migration: invite links — the core in the database (invites PR 3/5)
-- =============================================================================
--
-- ARCHITECTURE.md #52. A manager of a small root org (a shopping list's org,
-- ARCHITECTURE.md #38) creates a one-time link; someone opens /i/<code> and
-- joins that org as a plain "Member". No UI in this migration, no app code.
--
-- WHAT IS HERE
--   1. public.invite_links — the links. RLS on, NO policies, NO grants: nobody
--      reads or writes it directly. Only the functions below touch it.
--   2. private.user_has_permission — auth_user_has_permission for ANOTHER user
--      (the inviter, the person being removed). Callers use the existing one.
--   3. public.create_invite_link   — members.manage in THAT org, the org is
--      standalone (root, no children) AND was created as kind 'shopping_list'
--      (20261211000000), tool installed there, a valid target,
--      at most 10 open links per org. Returns the code.
--   4. public.get_public_invite    — anon-safe preview: list name, inviter's
--      display name (never the email), valid or not. No ids.
--   5. public.join_invite_link     — ONE locked transaction: checks, membership,
--      the "Member" role, tool install, mark used. All or nothing.
--   6. public.revoke_invite_link   — members.manage.
--   7. public.remove_org_member    — members.manage; never a manager; never self;
--      also drops the removed person's tool installs in that org.
--   8. THE GUARD EXCEPTION — private.invite_role_tickets + a narrow branch in
--      private.enforce_no_role_escalation (20260717000003). See section 8.
--
-- TOOLS SUPPORTED TODAY: only `shopping` (target = the list id in that org).
-- A tool joins the allow-list when its target check and preview name exist.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. invite_links
-- -----------------------------------------------------------------------------
-- 32 characters from 24 random bytes (192 bits), base64url, made in the
-- database. Never chosen by the caller.
create or replace function private.new_invite_code()
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');
$$;

revoke all on function private.new_invite_code() from public;

create table public.invite_links (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique default private.new_invite_code()
                  check (code ~ '^[A-Za-z0-9_-]{32}$'),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  definition_id uuid not null references public.app_definitions (id) on delete cascade,
  target_id     uuid,
  mode          text not null default 'member' check (mode in ('member', 'guest')),
  created_by    uuid not null references public.users (id) on delete cascade,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default (now() + interval '7 days'),
  max_uses      integer not null default 1 check (max_uses between 1 and 100),
  uses          integer not null default 0 check (uses >= 0 and uses <= max_uses),
  used_by       uuid references public.users (id) on delete set null,
  used_at       timestamptz,
  revoked_at    timestamptz
);

comment on table  public.invite_links        is 'One-time invite links (/i/<code>). RLS on with NO policies and NO grants: reachable only through create_invite_link / get_public_invite / join_invite_link / revoke_invite_link. ARCHITECTURE.md #52.';
comment on column public.invite_links.code   is '32 random base64url characters, made in the database. A secret: never logged (see 20261211000002).';
comment on column public.invite_links.mode   is '''member'' today. ''guest'' is reserved for a later PR and is refused by create_invite_link.';
comment on column public.invite_links.target_id is 'What the link opens inside the tool, e.g. the shopping list id. Checked against the org at create and at join.';

create index invite_links_org_open_idx on public.invite_links (org_id) where revoked_at is null;

alter table public.invite_links enable row level security;
revoke all on table public.invite_links from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. private.user_has_permission — same shape as auth_user_has_permission, for
--    a given user instead of auth.uid(). Internal only: no grants.
--
--    USED ONLY TO ASK ABOUT ANOTHER PERSON: "does the inviter still hold
--    members.manage?" (preview, join) and "is the person being removed a
--    manager?" (remove_org_member). Every check of the CALLER uses the existing
--    private.auth_user_has_permission. A deliberate copy (decided in review of
--    #41): sharing one body would mean changing the existing function that
--    every RLS rule calls. If auth_user_has_permission's rule ever changes,
--    change this one in the same migration.
-- -----------------------------------------------------------------------------
create or replace function private.user_has_permission(
  p_user_id uuid,
  p_org_id uuid,
  p_permission_key text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    join public.membership_roles mr on mr.membership_id = m.id
    join public.roles r on r.id = mr.role_id
    where m.user_id = p_user_id
      and m.organization_id = p_org_id
      and m.deleted_at is null
      and o.deleted_at is null
      and (
        r.is_admin
        or exists (
          select 1
          from public.role_permissions rp
          join public.permissions p on p.id = rp.permission_id
          where rp.role_id = r.id
            and p.key = p_permission_key
        )
      )
  );
$$;

revoke all on function private.user_has_permission(uuid, uuid, text) from public;

-- The target check, per tool. Today: shopping only — the list must live in
-- that org. Any other tool: false (refused).
create or replace function private.invite_target_ok(
  p_tool_key text,
  p_org_id uuid,
  p_target_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_tool_key
    when 'shopping' then exists (
      select 1 from public.shopping_lists l
      where l.id = p_target_id and l.org_id = p_org_id
    )
    else false
  end;
$$;

revoke all on function private.invite_target_ok(text, uuid, uuid) from public;

-- A link may only open a STANDALONE org: a root (no parent) with no child orgs.
-- That is the shape of a list's own org (ARCHITECTURE.md #38). It keeps a list
-- that lives inside a business (a restaurant's org, or a branch under it) from
-- becoming a door into the whole business.
create or replace function private.invite_org_is_standalone(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = p_org_id and o.parent_id is null
  )
  and not exists (
    select 1 from public.organizations c where c.parent_id = p_org_id
  );
$$;

revoke all on function private.invite_org_is_standalone(uuid) from public;

-- The org's kind must match the tool (20261211000000). Today: a shopping link
-- opens only an org created as kind 'shopping_list'. A 'general' org (a
-- restaurant, a family, …) never gets a link, whatever is installed in it.
create or replace function private.invite_org_kind_ok(p_tool_key text, p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = p_org_id
      and o.kind = case p_tool_key when 'shopping' then 'shopping_list' end
  );
$$;

revoke all on function private.invite_org_kind_ok(text, uuid) from public;

-- Is the tool still installed in the org (by anyone)?
create or replace function private.invite_tool_installed(p_definition_id uuid, p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.app_instances ai
    where ai.definition_id = p_definition_id and ai.org_id = p_org_id
  );
$$;

revoke all on function private.invite_tool_installed(uuid, uuid) from public;

-- Is this link usable right now? Every rule except "who is joining".
create or replace function private.invite_link_is_valid(p_link public.invite_links)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_link.revoked_at is null
    and p_link.expires_at > now()
    and p_link.uses < p_link.max_uses
    and private.org_is_active(p_link.org_id)
    and private.invite_org_is_standalone(p_link.org_id)
    and private.invite_org_kind_ok(
          (select d.key from public.app_definitions d where d.id = p_link.definition_id),
          p_link.org_id)
    and private.invite_tool_installed(p_link.definition_id, p_link.org_id)
    and private.user_has_permission(p_link.created_by, p_link.org_id, 'members.manage')
    and private.invite_target_ok(
          (select d.key from public.app_definitions d where d.id = p_link.definition_id),
          p_link.org_id,
          p_link.target_id);
$$;

revoke all on function private.invite_link_is_valid(public.invite_links) from public;

-- -----------------------------------------------------------------------------
-- 3. create_invite_link
-- -----------------------------------------------------------------------------
create or replace function public.create_invite_link(
  p_org_id uuid,
  p_tool_key text,
  p_target_id uuid,
  p_mode text default 'member'
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_def  uuid;
  v_open integer;
  v_code text;
begin
  if v_uid is null then
    raise exception 'invite_not_authenticated' using errcode = 'insufficient_privilege';
  end if;

  if coalesce(p_mode, '') <> 'member' then
    raise exception 'invite_mode_not_supported' using errcode = 'invalid_parameter_value';
  end if;

  -- members.manage in THIS org exactly (no walking up the tree).
  if not private.auth_user_has_permission(p_org_id, 'members.manage') then
    raise exception 'invite_not_allowed' using errcode = 'insufficient_privilege';
  end if;

  -- Only a standalone org (root, no children): never a business or a branch.
  if not private.invite_org_is_standalone(p_org_id) then
    raise exception 'invite_org_not_standalone' using errcode = 'check_violation';
  end if;

  -- The tool must be installed in this org (by anyone).
  select d.id into v_def
  from public.app_definitions d
  where d.key = p_tool_key
    and exists (
      select 1 from public.app_instances ai
      where ai.definition_id = d.id and ai.org_id = p_org_id
    );
  if v_def is null then
    raise exception 'invite_tool_not_installed' using errcode = 'insufficient_privilege';
  end if;

  if not private.invite_target_ok(p_tool_key, p_org_id, p_target_id) then
    raise exception 'invite_bad_target' using errcode = 'invalid_parameter_value';
  end if;

  -- Only an org CREATED as this tool's kind (a list's own org). A 'general'
  -- org is refused even when standalone with a list and the tool installed.
  -- (After the target check, so an unsupported tool still reads as a bad
  -- target.)
  if not private.invite_org_kind_ok(p_tool_key, p_org_id) then
    raise exception 'invite_org_wrong_kind' using errcode = 'check_violation';
  end if;

  -- Cap: 10 open links per org. Serialize creators of the same org so two
  -- parallel calls cannot both see 9.
  perform pg_advisory_xact_lock(hashtextextended('invite_links:' || p_org_id::text, 0));
  select count(*) into v_open
  from public.invite_links l
  where l.org_id = p_org_id
    and l.revoked_at is null
    and l.expires_at > now()
    and l.uses < l.max_uses;
  if v_open >= 10 then
    raise exception 'invite_too_many_open_links' using errcode = 'check_violation';
  end if;

  insert into public.invite_links (org_id, definition_id, target_id, mode, created_by)
  values (p_org_id, v_def, p_target_id, 'member', v_uid)
  returning code into v_code;

  return v_code;
end;
$$;

revoke all on function public.create_invite_link(uuid, text, uuid, text) from public, anon;
grant execute on function public.create_invite_link(uuid, text, uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. get_public_invite — like get_public_business_card: anon may call it.
--    Always ONE row. Unknown and invalid codes look the same (all null, false),
--    so the page cannot be used to test which codes exist.
-- -----------------------------------------------------------------------------
create or replace function public.get_public_invite(p_code text)
returns table (list_name text, inviter_name text, is_valid boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.invite_links;
begin
  select * into v_link from public.invite_links l where l.code = p_code;

  if v_link.id is null or not private.invite_link_is_valid(v_link) then
    return query select null::text, null::text, false;
    return;
  end if;

  return query
    select
      (select sl.name from public.shopping_lists sl
        where sl.id = v_link.target_id and sl.org_id = v_link.org_id),
      (select u.display_name from public.users u where u.id = v_link.created_by),
      true;
end;
$$;

revoke all on function public.get_public_invite(text) from public;
grant execute on function public.get_public_invite(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 8a. The ticket table for the guard exception (section 8 explains).
--     private schema, RLS on, no policies, no grants. Only SECURITY DEFINER
--     code owned by the migration role can write it — and only
--     join_invite_link does.
-- -----------------------------------------------------------------------------
create table private.invite_role_tickets (
  txid          bigint not null,
  user_id       uuid not null,
  membership_id uuid not null,
  role_id       uuid not null,
  org_id        uuid not null,
  primary key (txid, membership_id, role_id)
);

comment on table private.invite_role_tickets is 'One-shot permission slip, written ONLY by public.join_invite_link inside its own transaction and consumed by private.enforce_no_role_escalation. Never readable or writable by any client. ARCHITECTURE.md #52.';

alter table private.invite_role_tickets enable row level security;
revoke all on table private.invite_role_tickets from public, anon, authenticated, service_role;

-- Consume a ticket. True only if ALL hold:
--   - a ticket for exactly this (membership, role, org) was written in THIS
--     transaction (txid_current()),
--   - it names auth.uid(), and the membership is auth.uid()'s own, active,
--   - the role is non-admin, named 'Member', in that org, and grants NO
--     permission at all.
-- The ticket is deleted either way (one-shot).
create or replace function private.consume_invite_role_ticket(
  p_membership_id uuid,
  p_role_id uuid,
  p_org_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_found boolean;
begin
  delete from private.invite_role_tickets t
  where t.txid = txid_current()
    and t.membership_id = p_membership_id
    and t.role_id = p_role_id
    and t.org_id = p_org_id
    and t.user_id = auth.uid()
  returning true into v_found;

  if not coalesce(v_found, false) then
    return false;
  end if;

  return exists (
    select 1
    from public.memberships m
    join public.roles r on r.id = p_role_id
    where m.id = p_membership_id
      and m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.deleted_at is null
      and r.organization_id = p_org_id
      and not r.is_admin
      and r.name = 'Member'
      and not exists (select 1 from public.role_permissions rp where rp.role_id = r.id)
  );
end;
$$;

revoke all on function private.consume_invite_role_ticket(uuid, uuid, uuid) from public;

-- -----------------------------------------------------------------------------
-- 8b. The guard, re-created with ONE new branch: (a3). Everything else is
--     20260717000003's body, unchanged.
-- -----------------------------------------------------------------------------
create or replace function private.enforce_no_role_escalation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role_name text;
begin
  -- (a) Bootstrap: an org with no role assignments at all. INSERT only.
  --     See 20260717000003.
  if tg_op = 'INSERT' and not exists (
    select 1
    from public.membership_roles mr
    where mr.organization_id = new.organization_id
  ) then
    return new;
  end if;

  -- (a2) Referential cleanup: the parent membership or role is already gone.
  --      See 20260717000003.
  if tg_op = 'DELETE' and (
    not exists (select 1 from public.memberships m where m.id = old.membership_id)
    or not exists (select 1 from public.roles r where r.id = old.role_id)
  ) then
    return old;
  end if;

  -- (b) INSERT / UPDATE: you must be entitled to confer the role you are writing.
  if tg_op in ('INSERT', 'UPDATE') then
    if not private.auth_user_may_assign_role(new.organization_id, new.role_id) then
      -- (a3) INVITE EXCEPTION (20261211000001, ARCHITECTURE.md #52). INSERT only,
      --      never UPDATE. Passes ONLY with a ticket that join_invite_link wrote
      --      in this same transaction, for this caller's own active membership,
      --      and only for the org's non-admin 'Member' role with zero
      --      permissions. No client can write a ticket (private table, no
      --      grants), so no client can reach this branch except through
      --      join_invite_link.
      if tg_op = 'INSERT'
         and private.consume_invite_role_ticket(new.membership_id, new.role_id, new.organization_id)
      then
        return new;
      end if;

      select r.name into v_role_name from public.roles r where r.id = new.role_id;
      raise exception 'Not allowed to assign the role "%" — you must hold an admin role in this organization, or hold that role yourself.',
        coalesce(v_role_name, new.role_id::text)
        using errcode = 'insufficient_privilege',
              hint = 'Assigning a role you do not hold is privilege escalation. Ask an admin of this organization.';
    end if;
  end if;

  -- (c) UPDATE / DELETE: you must be entitled to confer the role you are removing.
  if tg_op in ('UPDATE', 'DELETE') then
    if not private.auth_user_may_assign_role(old.organization_id, old.role_id) then
      select r.name into v_role_name from public.roles r where r.id = old.role_id;
      raise exception 'Not allowed to revoke the role "%" — you must hold an admin role in this organization, or hold that role yourself.',
        coalesce(v_role_name, old.role_id::text)
        using errcode = 'insufficient_privilege',
              hint = 'Revoking a role you do not hold lets you strip other members of authority you never had.';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

comment on function private.enforce_no_role_escalation() is 'BEFORE ROW guard on membership_roles: you may only assign/revoke a role you could already confer (admin in the org, or a holder of that role). Exempts the very first assignment in an org (bootstrap; 20260717000003) and ONE invite case: INSERT of the zero-permission non-admin ''Member'' role on the caller''s own membership, with a ticket written by join_invite_link in the same transaction (20261211000001). Fires for service_role too.';

revoke all on function private.enforce_no_role_escalation() from public;

-- -----------------------------------------------------------------------------
-- 5. join_invite_link — one function, one transaction, the link row locked.
-- -----------------------------------------------------------------------------
create or replace function public.join_invite_link(p_code text)
returns table (org_id uuid, target_id uuid, tool_key text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_link       public.invite_links;
  v_tool       text;
  v_membership public.memberships;
  v_member_role uuid;
begin
  if v_uid is null then
    raise exception 'invite_not_authenticated' using errcode = 'insufficient_privilege';
  end if;

  -- Lock the link row: a second caller on the same code waits here and then
  -- sees uses = max_uses.
  select * into v_link
  from public.invite_links l
  where l.code = p_code
  for update;

  if v_link.id is null then
    raise exception 'invite_invalid' using errcode = 'no_data_found';
  end if;

  select d.key into v_tool from public.app_definitions d where d.id = v_link.definition_id;

  -- The same structure checks as invite_link_is_valid, re-run under the lock:
  -- org alive, still standalone, tool still installed, target still there.
  if not private.org_is_active(v_link.org_id)
     or not private.invite_org_is_standalone(v_link.org_id)
     or not private.invite_org_kind_ok(v_tool, v_link.org_id)
     or not private.invite_tool_installed(v_link.definition_id, v_link.org_id)
     or not private.invite_target_ok(v_tool, v_link.org_id, v_link.target_id) then
    raise exception 'invite_invalid' using errcode = 'no_data_found';
  end if;

  -- Already an active member: success, the link is NOT used up.
  if exists (
    select 1 from public.memberships m
    where m.user_id = v_uid and m.organization_id = v_link.org_id and m.deleted_at is null
  ) then
    return query select v_link.org_id, v_link.target_id, v_tool;
    return;
  end if;

  if v_link.revoked_at is not null then
    raise exception 'invite_revoked' using errcode = 'check_violation';
  end if;
  if v_link.expires_at <= now() then
    raise exception 'invite_expired' using errcode = 'check_violation';
  end if;
  if v_link.uses >= v_link.max_uses then
    raise exception 'invite_used' using errcode = 'check_violation';
  end if;
  if not private.user_has_permission(v_link.created_by, v_link.org_id, 'members.manage') then
    raise exception 'invite_inviter_lost_access' using errcode = 'check_violation';
  end if;

  -- The org's plain Member role: non-admin, named 'Member', no permissions.
  select r.id into v_member_role
  from public.roles r
  where r.organization_id = v_link.org_id
    and r.name = 'Member'
    and not r.is_admin
    and not exists (select 1 from public.role_permissions rp where rp.role_id = r.id);
  if v_member_role is null then
    raise exception 'invite_no_member_role' using errcode = 'check_violation';
  end if;

  -- Membership: new, or bring back the one who left.
  select * into v_membership
  from public.memberships m
  where m.user_id = v_uid and m.organization_id = v_link.org_id
  for update;

  if v_membership.id is null then
    insert into public.memberships (user_id, organization_id)
    values (v_uid, v_link.org_id)
    returning * into v_membership;
  else
    -- A former admin who is the org's LAST admin assignment: wiping their roles
    -- would leave the org with no admin, which the last-admin guard
    -- (20260609000005) refuses at commit with a technical error. Say it clearly
    -- here instead; nothing has been written yet.
    if exists (
         select 1 from public.membership_roles mr
         join public.roles r on r.id = mr.role_id
         where mr.membership_id = v_membership.id and r.is_admin
       )
       and not exists (
         select 1 from public.membership_roles mr
         join public.roles r on r.id = mr.role_id
         where mr.organization_id = v_link.org_id
           and mr.membership_id <> v_membership.id
           and r.is_admin
       )
    then
      raise exception 'invite_returning_last_admin' using errcode = 'check_violation',
        hint = 'This person was the org''s last admin. Make someone else admin first.';
    end if;

    update public.memberships m set deleted_at = null
    where m.id = v_membership.id;

    -- Drop EVERY old role. The normal guard allows it: you may always remove a
    -- role you hold yourself. A former admin comes back as a plain Member.
    delete from public.membership_roles mr
    where mr.membership_id = v_membership.id;
  end if;

  -- The ticket, then the one role it allows (guard branch (a3)).
  insert into private.invite_role_tickets (txid, user_id, membership_id, role_id, org_id)
  values (txid_current(), v_uid, v_membership.id, v_member_role, v_link.org_id);

  insert into public.membership_roles (membership_id, role_id, organization_id)
  values (v_membership.id, v_member_role, v_link.org_id);

  -- Never leave a ticket behind.
  delete from private.invite_role_tickets t where t.txid = txid_current();

  -- Install the tool for the newcomer (the tool's home screen, ARCHITECTURE #38).
  insert into public.app_instances (definition_id, owner_id, org_id)
  values (v_link.definition_id, v_uid, v_link.org_id)
  on conflict on constraint app_instances_owner_org_definition_unique do nothing;

  update public.invite_links l
  set uses = l.uses + 1, used_by = v_uid, used_at = now()
  where l.id = v_link.id;

  return query select v_link.org_id, v_link.target_id, v_tool;
end;
$$;

revoke all on function public.join_invite_link(text) from public, anon;
grant execute on function public.join_invite_link(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. revoke_invite_link
-- -----------------------------------------------------------------------------
create or replace function public.revoke_invite_link(p_code text)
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

  select * into v_link from public.invite_links l where l.code = p_code for update;

  -- Unknown code and "not yours to revoke" give the same answer.
  if v_link.id is null
     or not private.auth_user_has_permission(v_link.org_id, 'members.manage') then
    raise exception 'invite_not_allowed' using errcode = 'insufficient_privilege';
  end if;

  update public.invite_links l
  set revoked_at = coalesce(l.revoked_at, now())
  where l.id = v_link.id;
end;
$$;

revoke all on function public.revoke_invite_link(text) from public, anon;
grant execute on function public.revoke_invite_link(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. remove_org_member — soft delete, same as "leave" (roles stay; a return
--    through a link wipes them). Never a manager (is_admin or members.manage),
--    never yourself.
-- -----------------------------------------------------------------------------
create or replace function public.remove_org_member(p_org_id uuid, p_user_id uuid)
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
    raise exception 'member_not_authenticated' using errcode = 'insufficient_privilege';
  end if;
  if not private.auth_user_has_permission(p_org_id, 'members.manage') then
    raise exception 'member_remove_not_allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_user_id = v_uid then
    raise exception 'member_remove_self' using errcode = 'check_violation';
  end if;
  if private.user_has_permission(p_user_id, p_org_id, 'members.manage') then
    raise exception 'member_remove_manager' using errcode = 'check_violation';
  end if;

  update public.memberships m
  set deleted_at = now()
  where m.organization_id = p_org_id
    and m.user_id = p_user_id
    and m.deleted_at is null;

  if not found then
    raise exception 'member_not_found' using errcode = 'no_data_found';
  end if;

  -- Their tool installs in THIS org go too (a return by link re-installs).
  delete from public.app_instances ai
  where ai.org_id = p_org_id and ai.owner_id = p_user_id;
end;
$$;

revoke all on function public.remove_org_member(uuid, uuid) from public, anon;
grant execute on function public.remove_org_member(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. THE GUARD EXCEPTION, IN ONE PLACE
-- -----------------------------------------------------------------------------
-- The guard (20260717000003) says: you may only hand out a role you hold, or
-- any role if you are an admin. A newcomer holds nothing, so on their own they
-- could never be given "Member". join_invite_link runs AS the newcomer
-- (auth.uid() = them), on purpose: that keeps every other check honest.
--
-- So the guard gets one narrow door, (a3), opened by a one-shot ticket:
--   * Only INSERT. Never UPDATE, never DELETE.
--   * Only with a ticket row in private.invite_role_tickets, written in the
--     SAME transaction (txid_current()). Tickets are deleted on use, and
--     join_invite_link deletes any left over before it returns.
--   * Only for the caller's own active membership (ticket user = membership
--     user = auth.uid()).
--   * Only for the org's role named 'Member', not is_admin, granting ZERO
--     permissions. Even through the door, the most anyone gets is "member".
--   * No client can write a ticket: the table is in `private` (not exposed by
--     the API), RLS on with no policies, and every grant revoked — including
--     service_role. The one writer is join_invite_link, which writes it only
--     after every link check passed, under the link's row lock.
-- =============================================================================
