"use server";

/**
 * The platform admin tool's writes: a first-login link for an account that has
 * not chosen a password yet (the staff tool's rule, with "platform owner" as the
 * actor check), and block / unblock — see lib/platform-admin-core.ts. The owner status is
 * re-checked here, per call, from the caller's own session; nothing the browser
 * sends is trusted except the target user id.
 */
import { revalidatePath } from "next/cache";
import { getBaseUrl } from "@/lib/base-url";
import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createCortexAdminClient } from "@/lib/supabase/admin";
import {
  issuePlatformLoginLinkCore,
  setUserBlockedCore,
  type BlockError,
  type PlatformLoginLink,
} from "@/lib/platform-admin-core";

export type PlatformLoginLinkResult =
  | { ok: true; data: PlatformLoginLink }
  | { ok: false; error: "notFound" | "loginLinkNotEligible" | "failed" };

export async function issuePlatformLoginLinkAction(
  userId: string,
): Promise<PlatformLoginLinkResult> {
  // The same guard as every page (signed in, password chosen, in an org); its
  // active org is where the audit row goes (ai_log.org_id is NOT NULL).
  const session = await requireSession();
  const rlsDb = await createSupabaseServerClient();
  if (!rlsDb) return { ok: false, error: "notFound" };
  const res = await issuePlatformLoginLinkCore(
    { rlsDb, serviceDb: createCortexAdminClient() },
    {
      userId: typeof userId === "string" ? userId : "",
      baseUrl: await getBaseUrl(),
      auditOrgId: session.orgId,
    },
  );
  if ("error" in res) {
    const error =
      res.error === "notFound" || res.error === "loginLinkNotEligible" ? res.error : "failed";
    return { ok: false, error };
  }
  return { ok: true, data: res };
}

export type SetUserBlockedResult = { ok: true } | { ok: false; error: BlockError };

/** Block (blocked=true) or unblock an account. Same per-call owner re-check; the
 * self / platform-owner refusals are decided on the server (setUserBlockedCore). */
export async function setUserBlockedAction(
  userId: string,
  blocked: boolean,
): Promise<SetUserBlockedResult> {
  const session = await requireSession();
  const rlsDb = await createSupabaseServerClient();
  if (!rlsDb) return { ok: false, error: "notFound" };
  const res = await setUserBlockedCore(
    { rlsDb, serviceDb: createCortexAdminClient() },
    {
      userId: typeof userId === "string" ? userId : "",
      blocked: blocked === true,
      auditOrgId: session.orgId,
    },
  );
  if ("error" in res) return { ok: false, error: res.error };
  // The action's response carries the re-read page (badge, button, stats, log) —
  // a client router.refresh() after the await was not reliably picked up.
  revalidatePath("/tools/admin");
  return { ok: true };
}
