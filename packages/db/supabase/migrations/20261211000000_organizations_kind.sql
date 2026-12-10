-- =============================================================================
-- Migration: organizations.kind — what an org IS, fixed at creation
-- =============================================================================
--
-- ARCHITECTURE.md #52 (invites PR 3/5). An invite link may open ONLY a shopping
-- list's own root org. "Standalone" (no parent, no children) is not enough: a
-- restaurant with no branches looks standalone, and its manager could install
-- the shopping tool, add a list, make a link, and let the invitee into the whole
-- restaurant. So the org itself says what it is.
--
--   1. organizations.kind: 'general' (default, every ordinary org) or
--      'shopping_list'. Set ONLY when the org is created
--      (@platform/auth createOrganizationForCurrentUser, option `kind`).
--   2. Careful marking of EXISTING list orgs (section 2), in this migration
--      only. There is no function, action or policy that marks an org later.
--   3. A trigger that refuses ANY change of kind after creation — for every
--      caller, the service key included (triggers fire for service_role).
--      Created AFTER section 2, so the marking above is the last change ever.
--
-- Clients cannot write organizations at all (SELECT policy only), so section 3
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

comment on column public.organizations.kind is 'What the org is, fixed at creation and never changed (trigger organizations_kind_immutable). general = an ordinary org; shopping_list = a list''s own root org (ARCHITECTURE.md #38), the only kind an invite link may open (#52).';

-- -----------------------------------------------------------------------------
-- 2. Mark EXISTING list orgs — only when ALL five hold:
--      (1) no parent, and no org under it;
--      (2) the name has the shape shopping.create_list gives it:
--          "<list name> · <6 lowercase letters/digits>";
--      (3) exactly one shopping list lives in it;
--      (4) exactly one membership row (active or not): only its creator;
--      (5) the shopping tool is installed there, and NO other tool is.
--    Anything else stays 'general' and simply cannot get an invite link: a
--    miss fails closed. The candidates MUST be reviewed by hand with the
--    read-only query in PR #41 before this migration runs.
-- -----------------------------------------------------------------------------
-- BACKFILL BEGIN (the test harness runs exactly this block; keep the markers)
update public.organizations o
set kind = 'shopping_list'
where o.kind = 'general'
  and o.parent_id is null
  and not exists (select 1 from public.organizations c where c.parent_id = o.id)
  and o.name ~ ' · [a-z0-9]{6}$'
  and (select count(*) from public.shopping_lists l where l.org_id = o.id) = 1
  and (select count(*) from public.memberships m where m.organization_id = o.id) = 1
  and exists (
    select 1 from public.app_instances ai
    join public.app_definitions d on d.id = ai.definition_id
    where ai.org_id = o.id and d.key = 'shopping'
  )
  and not exists (
    select 1 from public.app_instances ai
    join public.app_definitions d on d.id = ai.definition_id
    where ai.org_id = o.id and d.key <> 'shopping'
  );
-- BACKFILL END

-- -----------------------------------------------------------------------------
-- 3. Never changed after creation. BEFORE UPDATE, for every role.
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

comment on function private.enforce_org_kind_immutable() is 'BEFORE UPDATE guard on organizations: kind never changes after creation, for any caller including service_role. 20261211000000, ARCHITECTURE.md #52.';

revoke all on function private.enforce_org_kind_immutable() from public;

create trigger organizations_kind_immutable
  before update on public.organizations
  for each row
  execute function private.enforce_org_kind_immutable();
