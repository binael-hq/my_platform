/**
 * Shopping — sharing a list, the framework-free core (ARCHITECTURE.md #57).
 *
 * Every call takes a LIST id (or, to cancel, a link id) and finds the list's org
 * itself, under RLS (the user's own JWT): the org never comes from the browser.
 * A list the user cannot read has no org here, so nothing runs. The database
 * functions then check everything again as that user (#41: create / remove;
 * 20261215000007: open links, cancel by id, member names, leave).
 *
 * `requireListManager` is the SERVER check before rename / delete: it asks
 * `canManageOrg` (members.manage in the list's org). #40's policies refuse the
 * same writes in the database; this check does not depend on them.
 *
 * The client is a small interface so the local Docker harness
 * (apps/cortex/scripts/verify-shopping-share.ts) drives this exact code; the
 * server wiring (share-logic.ts) passes the Supabase RLS client.
 *
 * Invite codes are secrets: never logged, never put in an error, and never read
 * back (open links come by id).
 */
import {
  NO_ACCESS,
  SHARING_MISSING,
  createInviteRefusal,
  isMissingFunction,
  leaveRefusal,
  removeMemberRefusal,
  type CreateInviteResult,
  type LeaveListResult,
  type ListMember,
  type ListSharing,
  type OpenInvite,
  type RemoveMemberResult,
} from "./share";

export interface ShareDb {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string; code?: string | null } | null }>;
  /** The list's org as the user sees it under RLS; null = not readable. */
  listOrgId(listId: string): Promise<string | null>;
  /** The org's kind as the user sees it under RLS (#41: fixed at creation). */
  orgKind(orgId: string): Promise<string | null>;
  /** Does the signed-in user hold members.manage in this org? */
  canManageOrg(orgId: string): Promise<boolean>;
}

/** Thrown when a non-manager tries to rename / delete. The words map to a
 *  "not allowed" line in runIntentAction ("permission denied"). */
export const NOT_LIST_MANAGER = "shopping: permission denied (members.manage)";

async function orgOf(db: ShareDb, listId: string): Promise<string> {
  const orgId = await db.listOrgId(listId);
  // Same words as delete-list-logic: the screen shows a generic failure.
  if (!orgId) throw new Error("shopping: listNotFound");
  return orgId;
}

/** A database failure that is not a refusal the screen explains. */
function failed(fn: string, message: string): Error {
  return new Error(`shopping (${fn}): ${message}`);
}

/**
 * The server check before renaming or deleting a list: the caller must hold
 * members.manage in the LIST's org. Returns that org. Throws otherwise.
 */
export async function requireListManager(db: ShareDb, listId: string): Promise<string> {
  const orgId = await orgOf(db, listId);
  if (!(await db.canManageOrg(orgId))) throw new Error(NOT_LIST_MANAGER);
  return orgId;
}

interface MemberRow {
  user_id: string;
  display_name: string | null;
  is_manager: boolean;
  is_self: boolean;
}

/**
 * May I see / manage / share this list? Managers also get the member list.
 * The function MISSING in the database → SHARING_MISSING (the menu from before
 * sharing). Any other failure throws (the screen shows the short menu).
 */
export async function getListSharing(db: ShareDb, listId: string): Promise<ListSharing> {
  const orgId = await db.listOrgId(listId);
  if (!orgId) return NO_ACCESS;
  const res = await db.rpc("get_org_member_names", { p_org_id: orgId });
  if (res.error) {
    if (res.error.message.trim() === "member_not_allowed") return NO_ACCESS;
    if (isMissingFunction(res.error)) return SHARING_MISSING;
    throw failed("get_org_member_names", res.error.message);
  }
  const rows = (Array.isArray(res.data) ? res.data : []) as MemberRow[];
  const self = rows.find((r) => r.is_self);
  if (!self) return NO_ACCESS;
  const canManage = Boolean(self.is_manager);
  const members: ListMember[] = canManage
    ? rows.map((r) => ({
        userId: String(r.user_id),
        name: r.display_name,
        isManager: Boolean(r.is_manager),
        isSelf: Boolean(r.is_self),
      }))
    : [];
  const canShare = (await db.orgKind(orgId)) === "shopping_list";
  return { hasAccess: true, canManage, canShare, memberCount: rows.length, members, available: true };
}

/** A new invite link to this list. */
export async function createListInvite(db: ShareDb, listId: string): Promise<CreateInviteResult> {
  const orgId = await orgOf(db, listId);
  const res = await db.rpc("create_invite_link", {
    p_org_id: orgId,
    p_tool_key: "shopping",
    p_target_id: listId,
  });
  if (res.error) {
    const refusal = createInviteRefusal(res.error.message);
    if (refusal) return { error: refusal };
    throw failed("create_invite_link", res.error.message);
  }
  const code = typeof res.data === "string" ? res.data : null;
  if (!code) throw failed("create_invite_link", "no code");
  return { code };
}

interface OpenRow {
  id: string;
  expires_at: string | Date;
  created_at: string | Date;
}
const iso = (v: string | Date) => (v instanceof Date ? v.toISOString() : String(v));

/** This list's links that can still be used, newest first — ids, never codes. */
export async function listOpenInvites(db: ShareDb, listId: string): Promise<OpenInvite[]> {
  const orgId = await orgOf(db, listId);
  const res = await db.rpc("list_open_invite_links", { p_org_id: orgId });
  if (res.error) throw failed("list_open_invite_links", res.error.message);
  return ((Array.isArray(res.data) ? res.data : []) as OpenRow[]).map((r) => ({
    id: String(r.id),
    expiresAt: iso(r.expires_at),
    createdAt: iso(r.created_at),
  }));
}

/** Cancel one link by its id (the database checks members.manage in its org). */
export async function revokeListInvite(db: ShareDb, linkId: string): Promise<{ revoked: true }> {
  const res = await db.rpc("revoke_invite_link_by_id", { p_link_id: linkId });
  if (res.error) throw failed("revoke_invite_link_by_id", res.error.message);
  return { revoked: true };
}

/** Remove a member from the list's org (never a manager, never yourself). */
export async function removeListMember(
  db: ShareDb,
  listId: string,
  userId: string,
): Promise<RemoveMemberResult> {
  const orgId = await orgOf(db, listId);
  const res = await db.rpc("remove_org_member", { p_org_id: orgId, p_user_id: userId });
  if (res.error) {
    const refusal = removeMemberRefusal(res.error.message);
    if (refusal) return { error: refusal };
    throw failed("remove_org_member", res.error.message);
  }
  return { removed: true };
}

/** Leave the list: a member who is not a manager, while someone else stays. */
export async function leaveList(db: ShareDb, listId: string): Promise<LeaveListResult> {
  const orgId = await db.listOrgId(listId);
  if (!orgId) return { error: "notMember" };
  const res = await db.rpc("leave_list_org", { p_org_id: orgId });
  if (res.error) {
    const refusal = leaveRefusal(res.error.message);
    if (refusal) return { error: refusal };
    throw failed("leave_list_org", res.error.message);
  }
  return { left: true };
}
