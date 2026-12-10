import "server-only";

import type { SupabaseClient } from "@platform/db";
import { MUST_SET_PASSWORD_KEY, PENDING_PASSWORD_KEY } from "@/lib/pending-password";

/**
 * End the first-login era for an account that just got a GOOGLE identity
 * (ARCHITECTURE.md #49) — the Google counterpart of choosing a password.
 *
 * THE SERVER CHECKS, NOT THE BROWSER. We re-read the account with the service
 * client and act only if it really has an identity with provider "google". A
 * redirect to our return route proves nothing by itself.
 *
 * Same order as `setPasswordClearingPendingFlag` (lib/pending-password-server.ts):
 *   1. clear the links flag (from here no manager can mint a new link),
 *   2. void any outstanding link (mint a recovery token and throw it away —
 *      GoTrue keeps one per user),
 *   3. clear the must-set flag (lets the user into the app).
 * Fail closed: any failure stops and reports false; the user stays on the
 * set-password screen and can retry (the identity check passes again).
 *
 * Returns "noGoogle" when the account has no Google identity, "failed" on a
 * write failure, "ok" otherwise (also when there were no flags to clear).
 */
export async function endFirstLoginWithGoogle(
  admin: SupabaseClient,
  userId: string,
): Promise<"ok" | "noGoogle" | "failed"> {
  const fresh = await admin.auth.admin.getUserById(userId);
  const user = fresh.data?.user;
  if (fresh.error || !user) return "failed";
  const hasGoogle = (user.identities ?? []).some((i) => i.provider === "google");
  if (!hasGoogle) return "noGoogle";

  const meta = (user.app_metadata ?? {}) as Record<string, unknown>;
  const pending = meta[PENDING_PASSWORD_KEY] != null;
  const mustSet = meta[MUST_SET_PASSWORD_KEY] === true;
  if (!pending && !mustSet) return "ok";

  try {
    if (pending) {
      const cleared = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { [PENDING_PASSWORD_KEY]: null },
      });
      if (cleared.error) return "failed";
    }
    if (!user.email) return "failed";
    const gen = await admin.auth.admin.generateLink({ type: "recovery", email: user.email });
    if (gen.error) return "failed";
    if (mustSet) {
      const released = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { [MUST_SET_PASSWORD_KEY]: null },
      });
      if (released.error) return "failed";
    }
  } catch {
    return "failed";
  }
  return "ok";
}
