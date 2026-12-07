/**
 * Staff — SERVER WIRING for the first-login link (see login-link-core.ts).
 *
 * SERVER-ONLY: it holds the service client and reads request headers (base URL),
 * so the client runtime injects throwing stubs instead of importing this — the
 * same split as candidates/invite-logic.ts.
 */
import "server-only";

import type { SupabaseClient } from "@platform/db";
import type { Ctx } from "@platform/cortex-core";
import {
  accountExistsCore,
  issueStaffLoginLinkCore,
  listPendingLoginsCore,
  markPendingPasswordCore,
  type StaffLoginLink,
} from "./login-link-core";

export interface StaffLoginLinkOps {
  issue(input: { userId: string }, ctx: Ctx): Promise<StaffLoginLink>;
  listPending(ctx: Ctx): Promise<string[]>;
  /** Before add_member: does an identity with this email already exist? */
  accountExists(email: string): Promise<boolean>;
  /** After add_member CREATED the account: stamp the pending-password flag. */
  markPendingPassword(userId: string, ctx: Ctx): Promise<boolean>;
}

export function createStaffLoginLinks({
  getRls,
  service,
  getBaseUrl,
}: {
  getRls: () => Promise<SupabaseClient>;
  service: SupabaseClient;
  getBaseUrl: () => Promise<string>;
}): StaffLoginLinkOps {
  return {
    async issue(input, ctx) {
      const rlsDb = await getRls();
      const baseUrl = await getBaseUrl();
      // The org is ALWAYS ctx.orgId (from the session) — never the caller's.
      const res = await issueStaffLoginLinkCore(
        { rlsDb, serviceDb: service },
        { userId: input.userId, orgId: ctx.orgId, baseUrl },
      );
      // Throw the stable key; runIntentAction maps it to a client code.
      if ("error" in res) throw new Error(res.error);
      return res;
    },
    accountExists(email) {
      return accountExistsCore(service, email);
    },
    markPendingPassword(userId, ctx) {
      return markPendingPasswordCore(service, { userId, orgId: ctx.orgId });
    },
    async listPending(ctx) {
      const rlsDb = await getRls();
      return listPendingLoginsCore({ rlsDb, serviceDb: service }, { orgId: ctx.orgId });
    },
  };
}
