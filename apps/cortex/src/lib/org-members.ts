/**
 * The org's members with their contact address — FOR THE ORG'S ADMIN ONLY.
 *
 * Replaces `@platform/auth`'s `getOrganizationMembers` for the app's two member
 * lists (`staff.list_members`, `shifts.list_org_members`). That helper selects
 * `users.email` through the caller's RLS client; since 20261215000001 a member's
 * client can no longer read that column (a co-member could read every email —
 * and a phone worker's phone, built into the internal address). Here:
 *
 *   - memberships / roles / names come through the same per-user RLS client,
 *     reading only the columns a co-member may see (`id, display_name`);
 *   - the emails come from `public.get_org_member_contacts`, which the DB answers
 *     only for an admin of that org (empty for anyone else). Until that migration
 *     is applied the RPC is missing, and the admin's emails are read the old way
 *     (see RPC_NOT_FOUND below) — so deploy order does not matter.
 *
 * The CALLER must still check `ctx.isAdmin` first (both intents do): the DB rule
 * is the wall, the server check is the door. Runs as the user — never service.
 * The package helper stays as it is (packages are not touched here).
 */
import type { SupabaseClient } from "@platform/db";

export interface OrgMemberRole {
  id: string;
  name: string;
  isAdmin: boolean;
}

export interface OrgMemberWithContact {
  membershipId: string;
  userId: string;
  /** "" when the DB returned no address for this member. */
  email: string;
  displayName: string | null;
  /** ISO timestamp of when the membership was created. */
  joinedAt: string;
  roles: OrgMemberRole[];
}

export async function listOrgMembersWithContacts(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<OrgMemberWithContact[]> {
  const membershipsRes = await supabase
    .from("memberships")
    .select("id, user_id, created_at")
    .eq("organization_id", organizationId);
  if (membershipsRes.error) {
    throw new Error(`listOrgMembersWithContacts (memberships): ${membershipsRes.error.message}`);
  }
  const memberships = (membershipsRes.data ?? []) as Array<{
    id: string;
    user_id: string;
    created_at: string;
  }>;
  if (memberships.length === 0) return [];

  const userIds = memberships.map((m) => m.user_id);
  const membershipIds = memberships.map((m) => m.id);

  // Names only — `email` is not readable through this client any more.
  const usersRes = await supabase.from("users").select("id, display_name").in("id", userIds);
  if (usersRes.error) {
    throw new Error(`listOrgMembersWithContacts (users): ${usersRes.error.message}`);
  }
  const nameById = new Map(
    ((usersRes.data ?? []) as Array<{ id: string; display_name: string | null }>).map((u) => [
      u.id,
      u.display_name,
    ]),
  );

  // Emails: the admin-only RPC. A non-admin gets an empty list, never an error.
  let contacts: Array<{ user_id: string; email: string }>;
  const contactsRes = await supabase.rpc("get_org_member_contacts", { p_org_id: organizationId });
  if (contactsRes.error && contactsRes.error.code === RPC_NOT_FOUND) {
    // The deploy landed BEFORE 20261215000001 was applied: the RPC does not
    // exist yet, and the old table-wide SELECT still does. Read the column the
    // old way so the admin's screen keeps working. Only reachable after the
    // caller's ctx.isAdmin check; disappears by itself once the migration runs
    // (the RPC exists, and this read would be refused anyway).
    const legacy = await supabase.from("users").select("id, email").in("id", userIds);
    if (legacy.error) {
      throw new Error(`listOrgMembersWithContacts (contacts, legacy): ${legacy.error.message}`);
    }
    contacts = ((legacy.data ?? []) as Array<{ id: string; email: string }>).map((u) => ({
      user_id: u.id,
      email: u.email,
    }));
  } else if (contactsRes.error) {
    throw new Error(`listOrgMembersWithContacts (contacts): ${contactsRes.error.message}`);
  } else {
    contacts = (contactsRes.data ?? []) as Array<{ user_id: string; email: string }>;
  }
  const emailById = new Map(contacts.map((c) => [c.user_id, c.email]));

  const mrRes = await supabase
    .from("membership_roles")
    .select("membership_id, role_id")
    .in("membership_id", membershipIds);
  if (mrRes.error) {
    throw new Error(`listOrgMembersWithContacts (membership_roles): ${mrRes.error.message}`);
  }
  const membershipRoles = (mrRes.data ?? []) as Array<{ membership_id: string; role_id: string }>;

  const roleById = new Map<string, OrgMemberRole>();
  const roleIds = Array.from(new Set(membershipRoles.map((mr) => mr.role_id)));
  if (roleIds.length > 0) {
    const rolesRes = await supabase.from("roles").select("id, name, is_admin").in("id", roleIds);
    if (rolesRes.error) {
      throw new Error(`listOrgMembersWithContacts (roles): ${rolesRes.error.message}`);
    }
    for (const r of (rolesRes.data ?? []) as Array<{ id: string; name: string; is_admin: boolean }>) {
      roleById.set(r.id, { id: r.id, name: r.name, isAdmin: Boolean(r.is_admin) });
    }
  }

  const rolesByMembership = new Map<string, OrgMemberRole[]>();
  for (const mr of membershipRoles) {
    const role = roleById.get(mr.role_id);
    if (!role) continue;
    const list = rolesByMembership.get(mr.membership_id) ?? [];
    list.push(role);
    rolesByMembership.set(mr.membership_id, list);
  }

  return memberships
    .map((m) => ({
      membershipId: m.id,
      userId: m.user_id,
      email: emailById.get(m.user_id) ?? "",
      displayName: nameById.get(m.user_id) ?? null,
      joinedAt: m.created_at,
      roles: rolesByMembership.get(m.id) ?? [],
    }))
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
}

/** PostgREST: "Could not find the function … in the schema cache". */
const RPC_NOT_FOUND = "PGRST202";

/** Thrown by an admin-only intent called by a non-admin. The message contains
 * "denied", which `runIntentAction` maps to the stable code "denied". */
export const ADMIN_ONLY_DENIED = "denied: admin only";
