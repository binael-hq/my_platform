-- =============================================================================
-- Migration: Member emails only in a business — never in a shared list or plan
-- =============================================================================
--
-- THE HOLE (ARCHITECTURE.md #60, open point)
--   public.get_org_member_contacts(org) (20261215000001) returns the org's
--   members' emails to anyone with an is_admin role in that org. The owner of a
--   shopping list or a training plan is the "admin" of the list's / plan's own
--   root org (ARCHITECTURE.md #38). Since invite links (#52), a stranger can join
--   a list org by link — so the list's owner could read the stranger's email
--   (and, for a phone worker, their phone, which the internal address is built
--   from) straight from PostgREST with their own token.
--
-- THE FIX
--   The function answers only for an ordinary business. An org is NOT a business
--   when ANY of these holds — then the result is empty, never an error:
--     (a) organizations.kind <> 'general' — a shopping list's org
--         ('shopping_list', 20261215000003), and any future kind
--         (e.g. 'training_plan') automatically;
--     (b) the org holds a training plan (public.workout_plans). Plans are created
--         as 'general' today (training/create-plan-core.ts sets no kind) and the
--         kind can never change (trigger organizations_kind_immutable), but a
--         plan's org holds exactly one plan (workout_plans_org_id_key) and a
--         plan is never created in a business — so "has a plan" marks it;
--     (c) the org holds a shopping list (public.shopping_lists) — for a list
--         org made before `kind` existed (none on the live database when this
--         was written; kept so an old one can never leak).
--   A business is untouched: its manager still gets the emails, so the staff
--   screen (phones of phone workers) and the shifts member list keep working.
--   If someone ever adds a list or plan row inside a business, the cost is that
--   business's manager seeing no emails — it fails closed, never open.
--
--   Same signature, same grants: `create or replace` keeps the EXECUTE grant to
--   `authenticated` and the revoke from public/anon. The app is unchanged.
--
-- Rollback (if ever needed): re-run section 2 of 20261215000001.
-- =============================================================================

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
        and o.kind = 'general'
        and r.is_admin
    )
    and not exists (select 1 from public.workout_plans wp where wp.org_id = p_org_id)
    and not exists (select 1 from public.shopping_lists sl where sl.org_id = p_org_id);
$$;

comment on function public.get_org_member_contacts(uuid) is
  'Emails of an org''s active members — only for a caller holding an is_admin role in that org, and only when the org is an ordinary business (kind general, no training plan, no shopping list); empty for anyone else. The only client path to public.users.email (column SELECT is revoked). ARCHITECTURE.md #60. 20261215000001, 20261215000008.';

-- Unchanged, repeated so this file stands alone.
revoke all on function public.get_org_member_contacts(uuid) from public, anon;
grant execute on function public.get_org_member_contacts(uuid) to authenticated;
