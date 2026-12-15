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
--   4. NO BACKFILL, on purpose: no existing org changes kind or gets an owner.
--      A signup org may well be a real business today (a solo owner's
--      restaurant), and nothing in the data tells them apart safely. Every
--      existing user gets a NEW personal space at their next sign-in
--      (requireSession -> ensurePersonalOrganization), and their existing orgs
--      stay exactly as they are.
--
-- WHAT IT DOES NOT CHANGE
--   get_org_member_contacts already answers only for kind 'general'
--   (20261215000008), so a personal space never returns member emails.
--   Invite links open only kind 'shopping_list' (20261215000004).
--
-- Rollback (if ever needed, before any personal space is created by the app —
-- this migration itself creates none):
--   drop trigger memberships_personal_guard on public.memberships;
--   drop trigger organizations_personal_guard on public.organizations;
--   drop function private.enforce_personal_membership_rules();
--   drop function private.enforce_personal_org_rules();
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
