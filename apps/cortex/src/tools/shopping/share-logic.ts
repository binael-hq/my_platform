/**
 * Shopping — the SERVER WIRING for sharing a list (ARCHITECTURE.md #57).
 *
 * SERVER-ONLY, the same seam as delete-list-logic.ts: the actor's RLS client
 * (their own JWT) for every read and every database function, so the database
 * sees the real person. Only "leave" also takes the service client, because it
 * reuses @platform/auth's existing `leaveOrganizationForCurrentUser` (its
 * last-org and last-admin guards). The client runtime injects throwing stubs.
 */
import "server-only";

import type { SupabaseClient } from "@platform/db";
import type { Ctx } from "@platform/cortex-core";
import { leaveOrganizationForCurrentUser } from "@platform/auth";
import {
  createListInvite,
  getListSharing,
  listOpenInvites,
  removeListMember,
  revokeListInvite,
  type ShareDb,
} from "./share-core";
import { leaveRefusal, type LeaveListResult } from "./share";
import type { ShoppingShare } from "./logic";

function shareDb(rls: SupabaseClient): ShareDb {
  return {
    rpc: (fn, args) => rls.rpc(fn, args),
    async listOrgId(listId) {
      // Read under RLS: a list the user cannot read has no org here.
      const res = await rls.from("shopping_lists").select("org_id").eq("id", listId).maybeSingle();
      if (res.error) throw new Error(`shopping (list org): ${res.error.message}`);
      const row = res.data as { org_id: string } | null;
      return row ? String(row.org_id) : null;
    },
  };
}

export function createShoppingShare({
  getRls,
  service,
}: {
  getRls: () => Promise<SupabaseClient>;
  service: SupabaseClient;
}): ShoppingShare {
  const db = async () => shareDb(await getRls());
  return {
    sharing: async ({ listId }, _ctx: Ctx) => getListSharing(await db(), listId),
    createInvite: async ({ listId }) => createListInvite(await db(), listId),
    openInvites: async ({ listId }) => ({ links: await listOpenInvites(await db(), listId) }),
    revokeInvite: async ({ code }) => revokeListInvite(await db(), code),
    removeMember: async ({ listId, userId }) => removeListMember(await db(), listId, userId),
    async leaveList({ listId }): Promise<LeaveListResult> {
      const rls = await getRls();
      const orgId = await shareDb(rls).listOrgId(listId);
      if (!orgId) return { error: "notMember" };
      const res = await leaveOrganizationForCurrentUser(rls, service, { organizationId: orgId });
      if (!res.error) return { left: true };
      const refusal = leaveRefusal(res.error);
      if (refusal) return { error: refusal };
      throw new Error(`shopping (leave): ${res.error}`);
    },
  };
}
