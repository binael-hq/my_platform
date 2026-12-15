-- =============================================================================
-- Migration: Every user has ONE personal space, which they can never leave
-- =============================================================================
--
-- THE DECISION (ARCHITECTURE.md #64)
--   Every user always has a personal space: their own root organization. It is
--   created with the account (signup, Google, an employee added by a manager,
--   a signup through an invite link) and goes away only with the account.
--   Until now nothing in the database said which org that was — it was an
--   ordinary 'general' org named after the user, like a training plan's org or
--   a business — so it could be hidden or left, and an employee had none.
--
-- WHAT THIS DOES
--   1. organizations.kind gains 'personal'.
--   2. organizations.personal_owner_id — whose personal space it is.
--        * only on kind 'personal'; a personal org is always a root org;
--        * ONE per user (unique index);
--        * set once (null -> the owner) and never changed; signup creates the
--          org before the user exists, so it is filled right after;
--        * ON DELETE CASCADE from public.users: deleting the account (the only
--          way out) deletes the space with it.
--   3. The personal space cannot be hidden (organizations.deleted_at) and its
--      owner cannot leave it (memberships.deleted_at) — for every caller, the
--      service key included (triggers fire for service_role). Only its owner
--      can ever be a member of it.
--   4. Backfill: today's personal space = the org the account was created with.
--      An org is marked ONLY when ALL of these hold, and only if exactly ONE
--      org of the user qualifies:
--        root, kind 'general', not hidden; named exactly like the user; created
--        within 10 minutes of the account (signup makes both together); the user
--        is its admin and its ONLY member ever (no other membership row, removed
--        ones included); no child orgs; no training plan; no shopping list.
--      A business (other members, now or before), a branch, a plan or a list is
--      never marked. Anyone else is NOT guessed for: the app creates a new
--      personal space for them at their next sign-in (requireSession).
--
-- WHAT IT DOES NOT CHANGE
--   get_org_member_contacts already answers only for kind 'general'
--   (20261215000008), so a personal space never returns member emails.
--   Invite links open only kind 'shopping_list' (20261215000004).
--
-- Rollback (if ever needed, before any personal space is created by the app):
--   drop trigger memberships_personal_guard on public.memberships;
--   drop trigger organizations_personal_guard on public.organizations;
--   alter table public.organizations disable trigger organizations_kind_immutable;
--   update public.organizations set personal_owner_id = null, kind = 'general' where kind = 'personal';
--   alter table public.organizations enable trigger organizations_kind_immutable;
--   alter table public.organizations drop column personal_owner_id;
--   (and restore the kind check without 'personal')
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The new kind.
-- -----------------------------------------------------------------------------
alter table public.organizations drop constraint organizations_kind_check;
alter table public.organizations
  add constraint organizations_kind_check check (kind in ('general', 'shopping_list', 'personal'));

-- -----------------------------------------------------------------------------
-- 2. Whose personal space — one per user, root only.
-- -----------------------------------------------------------------------------
alter table public.organizations
  add column personal_owner_id uuid references public.users (id) on delete cascade;

alter table public.organizations
  add constraint organizations_personal_owner_only_personal
    check (personal_owner_id is null or kind = 'personal'),
  add constraint organizations_personal_is_root
    check (kind <> 'personal' or parent_id is null);

create unique index organizations_one_personal_per_user
  on public.organizations (personal_owner_id)
  where personal_owner_id is not null;

comment on column public.organizations.personal_owner_id is 'For kind personal: the user whose personal space this is (one per user; set once, never changed; deleted with the user). Null on every other org. 20261215000009, ARCHITECTURE.md #64.';

comment on column public.organizations.kind is 'What the org is, fixed at creation and never changed (trigger organizations_kind_immutable). general = an ordinary org; shopping_list = a list''s own root org (ARCHITECTURE.md #38), the only kind an invite link may open (#54); personal = a user''s own space (#64).';

-- -----------------------------------------------------------------------------
-- 3a. organizations: the owner is set once; the space is never hidden.
-- -----------------------------------------------------------------------------
create or replace function private.enforce_personal_org_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.personal_owner_id is not null
     and new.personal_owner_id is distinct from old.personal_owner_id then
    raise exception 'personal_owner_immutable'
      using errcode = 'insufficient_privilege',
            hint = 'A personal space belongs to one user for good.';
  end if;
  if old.kind = 'personal' and old.deleted_at is null and new.deleted_at is not null then
    raise exception 'personal_org_cannot_be_hidden'
      using errcode = 'insufficient_privilege',
            hint = 'A personal space goes away only with its account.';
  end if;
  return new;
end;
$$;

comment on function private.enforce_personal_org_rules() is 'BEFORE UPDATE guard on organizations: personal_owner_id is set once and never changed; a personal space is never soft-deleted. For every caller. 20261215000009, ARCHITECTURE.md #64.';
revoke all on function private.enforce_personal_org_rules() from public;

create trigger organizations_personal_guard
  before update on public.organizations
  for each row
  execute function private.enforce_personal_org_rules();

-- -----------------------------------------------------------------------------
-- 3b. memberships: only the owner is ever in a personal space, and never leaves.
--     (A DELETE is not guarded: removing a whole org or account cascades here.)
-- -----------------------------------------------------------------------------
create or replace function private.enforce_personal_membership_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_kind  text;
begin
  select o.kind, o.personal_owner_id into v_kind, v_owner
  from public.organizations o
  where o.id = new.organization_id;

  if v_kind is distinct from 'personal' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if v_owner is null or new.user_id <> v_owner then
      raise exception 'personal_org_owner_only'
        using errcode = 'insufficient_privilege',
              hint = 'Only its owner can be a member of a personal space.';
    end if;
  elsif old.deleted_at is null and new.deleted_at is not null and old.user_id = v_owner then
    raise exception 'personal_org_cannot_be_left'
      using errcode = 'insufficient_privilege',
            hint = 'A personal space goes away only with its account.';
  end if;
  return new;
end;
$$;

comment on function private.enforce_personal_membership_rules() is 'BEFORE INSERT/UPDATE guard on memberships: only the owner joins a personal space, and the owner never leaves it. For every caller. 20261215000009, ARCHITECTURE.md #64.';
revoke all on function private.enforce_personal_membership_rules() from public;

create trigger memberships_personal_guard
  before insert or update on public.memberships
  for each row
  execute function private.enforce_personal_membership_rules();

-- -----------------------------------------------------------------------------
-- 4. Backfill: mark today's personal spaces — only the unambiguous ones.
--    The kind is immutable by trigger; this one-time marking switches it off
--    for the single UPDATE below and back on. One statement, no temp table, so
--    it works whether or not the runner wraps the file in a transaction.
-- -----------------------------------------------------------------------------
alter table public.organizations disable trigger organizations_kind_immutable;

update public.organizations o
set kind = 'personal',
    personal_owner_id = b.user_id
from (
  with candidates as (
    select u.id as user_id, o2.id as org_id
    from public.users u
    join public.memberships m
      on m.user_id = u.id and m.deleted_at is null
    join public.organizations o2
      on o2.id = m.organization_id
    where o2.parent_id is null
      and o2.kind = 'general'
      and o2.deleted_at is null
      and btrim(o2.name) = btrim(u.display_name)
      and abs(extract(epoch from (o2.created_at - u.created_at))) <= 600
      and exists (
        select 1
        from public.membership_roles mr
        join public.roles r on r.id = mr.role_id
        where mr.membership_id = m.id and r.is_admin
      )
      and not exists (
        select 1 from public.memberships x
        where x.organization_id = o2.id and x.user_id <> u.id
      )
      and not exists (select 1 from public.organizations c where c.parent_id = o2.id)
      and not exists (select 1 from public.workout_plans wp where wp.org_id = o2.id)
      and not exists (select 1 from public.shopping_lists sl where sl.org_id = o2.id)
  )
  select user_id, (array_agg(org_id))[1] as org_id
  from candidates
  group by user_id
  having count(*) = 1
) b
where o.id = b.org_id;

alter table public.organizations enable trigger organizations_kind_immutable;

do $$
declare
  v_marked int;
  v_users  int;
begin
  select count(*) into v_marked from public.organizations where kind = 'personal';
  select count(*) into v_users from public.users;
  raise notice 'personal spaces marked: %, users: %, left for the app to create at next sign-in: %',
    v_marked, v_users, v_users - v_marked;
end;
$$;
