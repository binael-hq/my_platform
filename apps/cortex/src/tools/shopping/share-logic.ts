/**
 * Shopping — the SERVER WIRING for sharing a list (ARCHITECTURE.md #57).
 *
 * SERVER-ONLY, the same seam as delete-list-logic.ts: the actor's RLS client
 * (their own JWT) for every read and every database function, so the database
 * sees the real person. No service client here.
 *
 * `canManageOrg` is @platform/auth's `hasPermission(…, "members.manage")`,
 * read through the same RLS client — it does not depend on any migration of the
 * invite PRs, so the rename / delete check works even before they are applied.
 */
import "server-only";

import type { SupabaseClient } from "@platform/db";
import type { Ctx } from "@platform/cortex-core";
import { hasPermission } from "@platform/auth";
import {
  createListInvite,
  getListSharing,
  leaveList,
  listOpenInvites,
  removeListMember,
  requireListManager,
  revokeListInvite,
  type ShareDb,
} from "./share-core";
import type { ShoppingShare } from "./logic";

export function shareDb(rls: SupabaseClient, userId: string): ShareDb {
  return {
    rpc: (fn, args) => rls.rpc(fn, args),
    async listOrgId(listId) {
      // Read under RLS: a list the user cannot read has no org here.
      const res = await rls.from("shopping_lists").select("org_id").eq("id", listId).maybeSingle();
      if (res.error) throw new Error(`shopping (list org): ${res.error.message}`);
      const row = res.data as { org_id: string } | null;
      return row ? String(row.org_id) : null;
    },
    async orgKind(orgId) {
      const res = await rls.from("organizations").select("kind").eq("id", orgId).maybeSingle();
      if (res.error) throw new Error(`shopping (org kind): ${res.error.message}`);
      const row = res.data as { kind: string } | null;
      return row ? String(row.kind) : null;
    },
    canManageOrg: (orgId) => hasPermission(rls, userId, orgId, "members.manage"),
  };
}

type GetRls = () => Promise<SupabaseClient>;

/**
 * The server check before rename / delete (ARCHITECTURE.md #57): members.manage
 * in the LIST's org, or it throws. Returns the list's org.
 */
export function createListManagerCheck({ getRls }: { getRls: GetRls }) {
  return async (listId: string, ctx: Ctx): Promise<string> =>
    requireListManager(shareDb(await getRls(), ctx.userId), listId);
}

export function createShoppingShare({ getRls }: { getRls: GetRls }): ShoppingShare {
  const db = async (ctx: Ctx) => shareDb(await getRls(), ctx.userId);
  return {
    sharing: async ({ listId }, ctx) => getListSharing(await db(ctx), listId),
    createInvite: async ({ listId }, ctx) => createListInvite(await db(ctx), listId),
    openInvites: async ({ listId }, ctx) => ({ links: await listOpenInvites(await db(ctx), listId) }),
    revokeInvite: async ({ linkId }, ctx) => revokeListInvite(await db(ctx), linkId),
    removeMember: async ({ listId, userId }, ctx) => removeListMember(await db(ctx), listId, userId),
    leaveList: async ({ listId }, ctx) => leaveList(await db(ctx), listId),
  };
}
