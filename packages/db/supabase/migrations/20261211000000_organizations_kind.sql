-- =============================================================================
-- Migration: organizations.kind — what an org IS, fixed at creation
-- =============================================================================
--
-- ARCHITECTURE.md #54 (invites PR 3/5). An invite link may open ONLY a shopping
-- list's own root org. "Standalone" (no parent, no children) is not enough: a
-- restaurant with no branches looks standalone, and its manager could install
-- the shopping tool, add a list, make a link, and let the invitee into the whole
-- restaurant. So the org itself says what it is.
--
--   1. organizations.kind: 'general' (default, every ordinary org) or
--      'shopping_list'. Set ONLY when the org is created
--      (@platform/auth createOrganizationForCurrentUser, option `kind`).
--   2. A trigger that refuses ANY change of kind after creation — for every
--      caller, the service key included (triggers fire for service_role).
--
-- NO marking of existing orgs: there is no function, action, policy or
-- backfill that turns an existing org into a list. Checked on the live
-- database before this PR: it holds no shopping list at all, so every existing
-- org correctly stays 'general', and each new list org is created with its kind.
--
-- Clients cannot write organizations at all (SELECT policy only), so section 2
-- is aimed at the service key and at future code: no server bug, script or
-- dashboard edit can turn a business into a "list".
--
-- `training_plan` will come with the training tool's own invite work.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The column. Existing rows get 'general'.
-- -----------------------------------------------------------------------------
alter table public.organizations
  add column kind text not null default 'general'
  constraint organizations_kind_check check (kind in ('general', 'shopping_list'));

comment on column public.organizations.kind is 'What the org is, fixed at creation and never changed (trigger organizations_kind_immutable). general = an ordinary org; shopping_list = a list''s own root org (ARCHITECTURE.md #38), the only kind an invite link may open (#54).';

-- -----------------------------------------------------------------------------
-- 2. Never changed after creation. BEFORE UPDATE, for every role.
-- -----------------------------------------------------------------------------
create or replace function private.enforce_org_kind_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind is distinct from old.kind then
    raise exception 'organization_kind_immutable'
      using errcode = 'insufficient_privilege',
            hint = 'An organization''s kind is set when it is created and can never change.';
  end if;
  return new;
end;
$$;

comment on function private.enforce_org_kind_immutable() is 'BEFORE UPDATE guard on organizations: kind never changes after creation, for any caller including service_role. 20261211000000, ARCHITECTURE.md #54.';

revoke all on function private.enforce_org_kind_immutable() from public;

create trigger organizations_kind_immutable
  before update on public.organizations
  for each row
  execute function private.enforce_org_kind_immutable();
