-- =============================================================================
-- Migration: Shopping lists — only the list org's MANAGER renames or deletes
--            the list row (invite links, PR 1 of 5)
-- =============================================================================
--
-- THE HOLE. 20261028000001 gave UPDATE and DELETE on `shopping_lists` to every
-- member of the list's org (`private.auth_user_can_write`, 'org' rows). Today
-- that is harmless — every list org has exactly one member, its creator. The
-- moment invite links let a second person join (later PRs), that person could
-- rename or delete the whole list. This closes it BEFORE anyone can join.
--
-- THE RULE. Renaming (UPDATE) or deleting (DELETE) a `shopping_lists` row now
-- needs BOTH:
--   1. `private.auth_user_can_write(...)` — unchanged, still the blocking base
--      (org-tree membership, visibility, record grants);
--   2. `private.auth_user_has_permission(org_id, 'members.manage')` — the caller
--      manages THIS list's org.
--
-- WHY `members.manage` (and not "owner_id = auth.uid()" or a raw is_admin):
--   * The list's creator is its org's admin: `createOrganizationForCurrentUser`
--     gives them the org's is_admin role, and auth_user_has_permission admits
--     any is_admin role through its `r.is_admin` short-circuit. So everything the
--     owner does today keeps working, with no role_permissions seeding.
--   * It is the SAME key the rest of the codebase uses for "manages this org"
--     (add member, first-login links), and the one the invite plan uses for
--     "may create an invite link". One notion of "the list's manager", not two.
--   * It checks the EXACT org (`m.organization_id = p_org_id`) — not the tree —
--     and only an ACTIVE membership in an ACTIVE org. Fails closed when
--     auth.uid() is null.
--   * Not `owner_id = auth.uid()`: owner_id is frozen at creation, so it could
--     never be handed to someone else, and it ignores whether the owner is still
--     a member at all.
--   * A plain Member role does NOT hold members.manage (it is admin-only, and
--     20260717000003 blocks a non-admin from conferring it), so an invited
--     member is shut out.
--
-- WHAT DOES NOT CHANGE
--   * SELECT and INSERT on `shopping_lists` — as before.
--   * `shopping_list_items` — every member still adds, checks, edits and deletes
--     items. "Clear bought" deletes items only, so it is untouched.
--   * List types (`shopping_list_type_links`) are a separate, personal table.
--   * The immutability trigger on `shopping_lists` — untouched.
--   * No grant, no function, no other table. memberships / membership_roles
--     are not touched.
--
-- Policies are ALTERed in place (same names), so nothing is dropped and there
-- is no moment without a policy.
-- =============================================================================

alter policy "update shopping lists you may write"
  on public.shopping_lists
  using (
    private.auth_user_can_write('shopping_lists', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'members.manage')
  )
  with check (
    private.auth_user_can_write('shopping_lists', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'members.manage')
  );

alter policy "delete shopping lists you may write"
  on public.shopping_lists
  using (
    private.auth_user_can_write('shopping_lists', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'members.manage')
  );

comment on table public.shopping_lists is
  'Cortex Shopping tool — one list per small root organization (the org is the list''s sharing boundary). Readable by the list org''s members; renaming/deleting the list needs members.manage in its org (20261210000001). Items stay writable by every member.';
