-- =============================================================================
-- Migration: joining a business by link — a REQUEST the manager approves
-- =============================================================================
--
-- ARCHITECTURE.md #68. Extends the invite links of #64 / #65 (same table, same
-- /i/<code> page, same code generator); it builds no second mechanism.
--
-- A manager of a business (an org of kind 'general' that is neither a training
-- plan nor a shopping list) keeps ONE open "join" link. Anyone who opens it and
-- taps "Continue" creates a PENDING REQUEST — never a membership. A request
-- gives no access to anything. Only a holder of members.manage in that exact
-- org approves or rejects it. Approval adds the person exactly as the staff
-- tool's manual "add employee" does today (@platform/auth addMemberToOrg): a
-- membership plus the org's non-admin "Member" role,
-- the role written AS THE MANAGER so the role guard (20260717000003) decides it
-- against the manager's own rights. No ticket, no new guard branch.
--
-- WHAT IS HERE
--   1. invite_links.purpose ('tool' | 'org_join'); definition_id is now null
--      for an org_join link. A CHECK fixes each purpose's shape. At most ONE
--      open org_join link per org (partial unique index). An org_join link never
--      expires on its own (expires_at = 'infinity') and its uses are never
--      counted: it lives until the manager cancels it.
--      Every existing function of #64 / #65 already refuses an org_join link
--      (its tool key is null, so invite_org_kind_ok is false): get_public_invite
--      says "not valid", join_invite_link and open_invite_as_member raise
--      invite_invalid. None of them is changed.
--   2. public.org_join_requests — RLS on, NO policies, NO grants. One row per
--      (org, person): a second tap never makes a second request.
--   3. Helpers: private.org_is_business, private.org_join_link_is_valid.
--   4. create_org_join_link(org)    — manager; cancels the open one, makes a new one.
--      get_org_join_link(org)       — manager; the open link's code (the
--                                      manager's screen shows it, QR included).
--      revoke_org_join_link(org)    — manager; cancels the open one.
--   5. get_public_org_invite(code)  — anon: business name, inviter's display
--                                      name, valid or not. Unknown = invalid.
--   6. request_org_join(code)       — the joiner, on a tap: 'member' (already
--                                      in: go in), 'pending', or 'declined'
--                                      (rejected through this same link). A phone-only
--                                      staff account (@staff.binael.co) is
--                                      refused with join_staff_account.
--   7. list_org_join_requests(org)  — manager; pending requests. Email / phone
--                                      only under get_org_member_contacts' rule
--                                      (an is_admin role in a business, #60).
--   8. approve_org_join_request(id) / reject_org_join_request(id) — manager of
--      THAT request's org; anyone else gets "not found".
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. invite_links: a second purpose
-- -----------------------------------------------------------------------------
alter table public.invite_links
  add column purpose text not null default 'tool'
    constraint invite_links_purpose_check check (purpose in ('tool', 'org_join'));

alter table public.invite_links alter column definition_id drop not null;

-- 'tool' rows are exactly what they were (a tool is always named). An
-- 'org_join' row names no tool and no target, is 'member' mode, and its uses
-- stay 0 (requests are rows of their own, not uses of the link).
alter table public.invite_links
  add constraint invite_links_purpose_shape check (
    (purpose = 'tool' and definition_id is not null)
    or (purpose = 'org_join' and definition_id is null and target_id is null
        and mode = 'member' and uses = 0)
  );

create unique index invite_links_one_open_org_join
  on public.invite_links (org_id)
  where purpose = 'org_join' and revoked_at is null;

comment on column public.invite_links.purpose is '''tool'' = a one-time link into a tool (#64, shopping). ''org_join'' = a business''s join link (#68): many people, no expiry, cancelled by the manager; using it only creates a pending request in org_join_requests.';
comment on table public.invite_links is 'Invite links (/i/<code>). RLS on with NO policies and NO grants: reachable only through the SECURITY DEFINER functions of 20261215000004, 20261215000006, 20261215000007 and 20261216000001. ARCHITECTURE.md #64, #68.';

-- -----------------------------------------------------------------------------
-- 2. org_join_requests
-- -----------------------------------------------------------------------------
create table public.org_join_requests (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  user_id     uuid not null references public.users (id) on delete cascade,
  link_id     uuid references public.invite_links (id) on delete set null,
  status      text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  decided_by  uuid references public.users (id) on delete set null,
  constraint org_join_requests_one_per_person unique (org_id, user_id)
);

comment on table public.org_join_requests is 'Requests to join a business through its join link (ARCHITECTURE.md #68). A request grants NOTHING. RLS on with NO policies and NO grants: reachable only through request_org_join / list_org_join_requests / approve_org_join_request / reject_org_join_request. One row per (org, person); after a rejection, only a tap on a NEW link puts the same row back to pending.';

create index org_join_requests_pending_idx
  on public.org_join_requests (org_id, created_at) where status = 'pending';

alter table public.org_join_requests enable row level security;
revoke all on table public.org_join_requests from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Helpers (internal: no grants)
-- -----------------------------------------------------------------------------
-- A business: alive, kind 'general', and not a training plan's or a shopping
-- list's org (the same test as get_org_member_contacts, 20261215000008). A
-- personal space is kind 'personal' (20261215000009), so never a business.
create or replace function private.org_is_business(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = p_org_id and o.deleted_at is null and o.kind = 'general'
  )
  and not exists (select 1 from public.workout_plans wp where wp.org_id = p_org_id)
  and not exists (select 1 from public.shopping_lists sl where sl.org_id = p_org_id);
$$;

revoke all on function private.org_is_business(uuid) from public;

-- Is this org_join link usable right now? Every rule except "who is asking".
create or replace function private.org_join_link_is_valid(p_link public.invite_links)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_link.id is not null
    and p_link.purpose = 'org_join'
    and p_link.revoked_at is null
    and p_link.expires_at > now()
    and private.org_is_business(p_link.org_id)
    and private.user_has_permission(p_link.created_by, p_link.org_id, 'members.manage');
$$;

revoke all on function private.org_join_link_is_valid(public.invite_links) from public;

-- -----------------------------------------------------------------------------
-- 4. The manager's link: create (replacing the open one), read, cancel
-- -----------------------------------------------------------------------------
create or replace function public.create_org_join_link(p_org_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_code text;
begin
  if v_uid is null then
    raise exception 'join_not_authenticated' using errcode = 'insufficient_privilege';
  end if;
  -- members.manage in THIS org exactly (no walking up the tree).
  if not private.auth_user_has_permission(p_org_id, 'members.manage') then
    raise exception 'join_not_allowed' using errcode = 'insufficient_privilege';
  end if;
  if not private.org_is_business(p_org_id) then
    raise exception 'join_org_not_business' using errcode = 'check_violation';
  end if;

  -- Serialize with any other create / revoke of this org's link.
  perform pg_advisory_xact_lock(hashtextextended('org_join_link:' || p_org_id::text, 0));

  update public.invite_links l
  set revoked_at = now()
  where l.org_id = p_org_id and l.purpose = 'org_join' and l.revoked_at is null;

  insert into public.invite_links (org_id, definition_id, target_id, mode, created_by, purpose, expires_at)
  values (p_org_id, null, null, 'member', v_uid, 'org_join', 'infinity')
  returning code into v_code;

  return v_code;
end;
$$;

revoke all on function public.create_org_join_link(uuid) from public, anon;
grant execute on function public.create_org_join_link(uuid) to authenticated;

-- The open link of the org, if it is still valid (none → no row). Its code is
-- returned on purpose: the manager's screen shows the link and its QR for as
-- long as it lives. Only a holder of members.manage in THAT org.
create or replace function public.get_org_join_link(p_org_id uuid)
returns table (code text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.invite_links;
begin
  if auth.uid() is null then
    raise exception 'join_not_authenticated' using errcode = 'insufficient_privilege';
  end if;
  if not private.auth_user_has_permission(p_org_id, 'members.manage') then
    raise exception 'join_not_allowed' using errcode = 'insufficient_privilege';
  end if;

  select * into v_link
  from public.invite_links l
  where l.org_id = p_org_id and l.purpose = 'org_join' and l.revoked_at is null;

  if private.org_join_link_is_valid(v_link) then
    return query select v_link.code, v_link.created_at;
  end if;
end;
$$;

revoke all on function public.get_org_join_link(uuid) from public, anon;
grant execute on function public.get_org_join_link(uuid) to authenticated;

-- Cancel the open link. Pending requests stay: the manager still decides them.
create or replace function public.revoke_org_join_link(p_org_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'join_not_authenticated' using errcode = 'insufficient_privilege';
  end if;
  if not private.auth_user_has_permission(p_org_id, 'members.manage') then
    raise exception 'join_not_allowed' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('org_join_link:' || p_org_id::text, 0));

  update public.invite_links l
  set revoked_at = now()
  where l.org_id = p_org_id and l.purpose = 'org_join' and l.revoked_at is null;
end;
$$;

revoke all on function public.revoke_org_join_link(uuid) from public, anon;
grant execute on function public.revoke_org_join_link(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. get_public_org_invite — like get_public_invite: anon may call it. Always
--    ONE row; unknown, cancelled and any other invalid code look the same.
-- -----------------------------------------------------------------------------
create or replace function public.get_public_org_invite(p_code text)
returns table (org_name text, inviter_name text, is_valid boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.invite_links;
begin
  select * into v_link from public.invite_links l where l.code = p_code;

  if not coalesce(private.org_join_link_is_valid(v_link), false) then
    return query select null::text, null::text, false;
    return;
  end if;

  return query
    select
      (select o.name from public.organizations o where o.id = v_link.org_id),
      (select u.display_name from public.users u where u.id = v_link.created_by),
      true;
end;
$$;

revoke all on function public.get_public_org_invite(text) from public;
grant execute on function public.get_public_org_invite(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. request_org_join — "Continue" on the page. Never a membership.
--    status 'member'  : already an active member; org_id is returned so the app
--                       can open it. Nothing is written.
--    status 'pending' : the request exists (new, or already waiting). org_id null.
--    status 'declined': this person was rejected through this same link; no
--                       new request until the manager makes a new link.
-- -----------------------------------------------------------------------------
create or replace function public.request_org_join(p_code text)
returns table (status text, org_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_link  public.invite_links;
  v_email text;
  v_open  integer;
  v_req   public.org_join_requests;
begin
  if v_uid is null then
    raise exception 'join_not_authenticated' using errcode = 'insufficient_privilege';
  end if;

  -- Lock the link row: a cancel that races this tap waits, or wins first.
  select * into v_link
  from public.invite_links l
  where l.code = p_code and l.purpose = 'org_join'
  for update;

  if v_link.id is null or not private.org_is_business(v_link.org_id) then
    raise exception 'join_invalid' using errcode = 'no_data_found';
  end if;

  -- One person, one org: serialize with approve / reject of this person's
  -- request (same lock there), so a tap racing an approval can never put an
  -- approved request back to pending. Statements after this see what the
  -- other side committed.
  perform pg_advisory_xact_lock(
    hashtextextended('org_join_request:' || v_link.org_id::text || ':' || v_uid::text, 0));

  -- Already an active member: go in. A request still marked pending (they
  -- were added by hand meanwhile) is closed, so it never lingers unseen.
  if exists (
    select 1 from public.memberships m
    where m.user_id = v_uid and m.organization_id = v_link.org_id and m.deleted_at is null
  ) then
    update public.org_join_requests r
    set status = 'approved', decided_at = now()
    where r.org_id = v_link.org_id and r.user_id = v_uid and r.status = 'pending';
    return query select 'member'::text, v_link.org_id;
    return;
  end if;

  -- Cancelled, or its creator no longer manages the org: one answer.
  if not private.org_join_link_is_valid(v_link) then
    raise exception 'join_invalid' using errcode = 'no_data_found';
  end if;

  -- A phone-only staff account (internal address, ARCHITECTURE.md #48) asks
  -- the manager instead: no request.
  select lower(coalesce(u.email, '')) into v_email from auth.users u where u.id = v_uid;
  if v_email like '%@staff.binael.co' then
    raise exception 'join_staff_account' using errcode = 'check_violation';
  end if;

  -- Same person, same org: one row.
  select * into v_req
  from public.org_join_requests r
  where r.org_id = v_link.org_id and r.user_id = v_uid
  for update;

  -- Already waiting: nothing new (no second request).
  if v_req.status = 'pending' then
    return query select 'pending'::text, null::uuid;
    return;
  end if;

  -- Rejected through THIS link: the manager decided. No new request until
  -- the manager hands out a new link — so a refused person cannot keep
  -- pushing themselves back to the top of the list.
  if v_req.status = 'rejected' and v_req.link_id is not distinct from v_link.id then
    return query select 'declined'::text, null::uuid;
    return;
  end if;

  -- A link passed around widely must not bury the manager: at most 100
  -- waiting requests per org (people already in do not count).
  select count(*) into v_open
  from public.org_join_requests r
  where r.org_id = v_link.org_id and r.status = 'pending'
    and not exists (
      select 1 from public.memberships m
      where m.user_id = r.user_id and m.organization_id = r.org_id and m.deleted_at is null
    );
  if v_open >= 100 then
    raise exception 'join_too_many_pending' using errcode = 'check_violation';
  end if;

  if v_req.id is null then
    insert into public.org_join_requests (org_id, user_id, link_id)
    values (v_link.org_id, v_uid, v_link.id);
  else
    -- Rejected through an older link, or approved and later removed: ask again.
    update public.org_join_requests r
    set status = 'pending', link_id = v_link.id, created_at = now(),
        decided_at = null, decided_by = null
    where r.id = v_req.id;
  end if;

  return query select 'pending'::text, null::uuid;
end;
$$;

revoke all on function public.request_org_join(text) from public, anon;
grant execute on function public.request_org_join(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. list_org_join_requests — the manager's screen
-- -----------------------------------------------------------------------------
create or replace function public.list_org_join_requests(p_org_id uuid)
returns table (
  id uuid,
  user_id uuid,
  display_name text,
  email text,
  phone text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_contacts boolean;
begin
  if auth.uid() is null then
    raise exception 'join_not_authenticated' using errcode = 'insufficient_privilege';
  end if;
  if not private.auth_user_has_permission(p_org_id, 'members.manage') then
    raise exception 'join_not_allowed' using errcode = 'insufficient_privilege';
  end if;

  -- Contacts under the existing rule for a business's manager
  -- (get_org_member_contacts, #60): an is_admin role in this org, and the org
  -- is a business. Otherwise the name only.
  v_contacts := private.org_is_business(p_org_id) and exists (
    select 1
    from public.memberships me
    join public.membership_roles mr on mr.membership_id = me.id
    join public.roles ro on ro.id = mr.role_id
    where me.user_id = auth.uid()
      and me.organization_id = p_org_id
      and me.deleted_at is null
      and ro.is_admin
  );

  return query
    select
      r.id,
      r.user_id,
      u.display_name,
      case when v_contacts then u.email end,
      case when v_contacts then
        -- The phone the app keeps for an account (a manager typed it when
        -- adding them somewhere, tools/staff STAFF_PHONE_KEY). Nobody signs up
        -- by phone, so there is no other source.
        nullif(au.raw_app_meta_data ->> 'cortex_staff_phone', '')
      end,
      r.created_at
    from public.org_join_requests r
    join public.users u on u.id = r.user_id
    left join auth.users au on au.id = r.user_id
    where r.org_id = p_org_id
      and r.status = 'pending'
      -- Someone added by hand meanwhile is no longer waiting.
      and not exists (
        select 1 from public.memberships m
        where m.user_id = r.user_id and m.organization_id = p_org_id and m.deleted_at is null
      )
    order by r.created_at desc;
end;
$$;

revoke all on function public.list_org_join_requests(uuid) from public, anon;
grant execute on function public.list_org_join_requests(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. approve / reject — the manager of THAT request's org only
-- -----------------------------------------------------------------------------
create or replace function public.approve_org_join_request(p_request_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_req        public.org_join_requests;
  v_role       uuid;
  v_membership public.memberships;
  v_email      text;
begin
  if v_uid is null then
    raise exception 'join_not_authenticated' using errcode = 'insufficient_privilege';
  end if;

  select * into v_req from public.org_join_requests r where r.id = p_request_id;

  -- Unknown, and "not your org's request", give the same answer.
  if v_req.id is null
     or not private.auth_user_has_permission(v_req.org_id, 'members.manage') then
    raise exception 'join_request_not_found' using errcode = 'no_data_found';
  end if;

  -- The same per-person lock as request_org_join, then the row again.
  perform pg_advisory_xact_lock(
    hashtextextended('org_join_request:' || v_req.org_id::text || ':' || v_req.user_id::text, 0));
  select * into v_req from public.org_join_requests r where r.id = p_request_id for update;

  -- Gone meanwhile (the account was deleted): the same answer as unknown.
  if v_req.id is null then
    raise exception 'join_request_not_found' using errcode = 'no_data_found';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'join_request_not_pending' using errcode = 'check_violation';
  end if;
  if not private.org_is_business(v_req.org_id) then
    raise exception 'join_org_not_business' using errcode = 'check_violation';
  end if;

  -- Never a phone-only staff account (the request could not have been made,
  -- checked again here).
  select lower(coalesce(u.email, '')) into v_email from auth.users u where u.id = v_req.user_id;
  if v_email like '%@staff.binael.co' then
    raise exception 'join_staff_account' using errcode = 'check_violation';
  end if;

  -- The role the manual add gives (addMemberToOrg): the org's non-admin
  -- "Member" (every org is created with it). Exactly that role — never an
  -- admin role, and no fallback to some other role the manager cannot see
  -- (review of #68): without it, nothing is added.
  select r.id into v_role
  from public.roles r
  where r.organization_id = v_req.org_id and not r.is_admin and r.name = 'Member';
  if v_role is null then
    raise exception 'join_no_member_role' using errcode = 'check_violation';
  end if;

  select * into v_membership
  from public.memberships m
  where m.user_id = v_req.user_id and m.organization_id = v_req.org_id
  for update;

  if v_membership.id is not null and v_membership.deleted_at is null then
    -- Already in (added by hand meanwhile): nothing to add.
    null;
  else
    if v_membership.id is null then
      insert into public.memberships (user_id, organization_id)
      values (v_req.user_id, v_req.org_id)
      returning * into v_membership;
    else
      -- Someone who left comes back as a plain member: every old role goes.
      -- The org's LAST admin assignment would be refused at commit by the
      -- last-admin guard; say it clearly instead (nothing written yet).
      if exists (
           select 1 from public.membership_roles mr
           join public.roles r on r.id = mr.role_id
           where mr.membership_id = v_membership.id and r.is_admin
         )
         and not exists (
           select 1 from public.membership_roles mr
           join public.roles r on r.id = mr.role_id
           where mr.organization_id = v_req.org_id
             and mr.membership_id <> v_membership.id
             and r.is_admin
         )
      then
        raise exception 'join_returning_last_admin' using errcode = 'check_violation';
      end if;

      update public.memberships m set deleted_at = null where m.id = v_membership.id;
      -- AS THE MANAGER: the role guard allows removing only roles the manager
      -- could confer.
      delete from public.membership_roles mr where mr.membership_id = v_membership.id;
    end if;

    -- AS THE MANAGER (auth.uid() = the approver): the role guard
    -- (20260717000003) decides this write against the manager's own rights,
    -- exactly as for a manual add. No ticket, no exception.
    insert into public.membership_roles (membership_id, role_id, organization_id)
    values (v_membership.id, v_role, v_req.org_id);
  end if;

  update public.org_join_requests r
  set status = 'approved', decided_at = now(), decided_by = v_uid
  where r.id = v_req.id;
end;
$$;

revoke all on function public.approve_org_join_request(uuid) from public, anon;
grant execute on function public.approve_org_join_request(uuid) to authenticated;

create or replace function public.reject_org_join_request(p_request_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.org_join_requests;
begin
  if v_uid is null then
    raise exception 'join_not_authenticated' using errcode = 'insufficient_privilege';
  end if;

  select * into v_req from public.org_join_requests r where r.id = p_request_id;

  if v_req.id is null
     or not private.auth_user_has_permission(v_req.org_id, 'members.manage') then
    raise exception 'join_request_not_found' using errcode = 'no_data_found';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('org_join_request:' || v_req.org_id::text || ':' || v_req.user_id::text, 0));
  select * into v_req from public.org_join_requests r where r.id = p_request_id for update;

  -- Gone meanwhile (the account was deleted): the same answer as unknown.
  if v_req.id is null then
    raise exception 'join_request_not_found' using errcode = 'no_data_found';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'join_request_not_pending' using errcode = 'check_violation';
  end if;

  -- The rejection holds for the link that is open NOW too (not only the one
  -- they used): after a rotation they cannot simply ask again on the new one.
  update public.org_join_requests r
  set status = 'rejected', decided_at = now(), decided_by = v_uid,
      link_id = coalesce(
        (select l.id from public.invite_links l
          where l.org_id = v_req.org_id and l.purpose = 'org_join' and l.revoked_at is null),
        r.link_id)
  where r.id = v_req.id;
end;
$$;

revoke all on function public.reject_org_join_request(uuid) from public, anon;
grant execute on function public.reject_org_join_request(uuid) to authenticated;
