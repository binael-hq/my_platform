// SERVER-ONLY. Uses the service client (app_metadata + token mint).
import "server-only";

import type { SupabaseClient } from "@platform/db";
import { PENDING_PASSWORD_KEY, pendingPasswordOrg } from "@/lib/pending-password";
import { createCortexAdminClient } from "@/lib/supabase/admin";

type UserLike = {
  id: string;
  email?: string | null;
  app_metadata?: Record<string, unknown> | null;
};

export type SetPasswordOutcome =
  | { ok: true }
  /** Our own failure (flag/token step) — nothing was changed. */
  | { ok: false; stage: "flag" }
  /** GoTrue refused the password; the flag was restored. */
  | { ok: false; stage: "password"; code: string | undefined };

/**
 * Set the signed-in user's password AND, for a staff account still flagged "no
 * password yet" (lib/pending-password.ts), end its first-login-link era — in an
 * order that leaves NO moment where a manager can obtain a working link for an
 * account whose owner has already chosen a password:
 *
 *   1. CLEAR the flag (fail closed: if this fails, stop — nothing changed).
 *      From here, any new mint fails its post-mint flag re-check.
 *   2. INVALIDATE any outstanding link: mint a fresh recovery token and throw it
 *      away. GoTrue keeps ONE recovery token per user, so this replaces whatever a
 *      manager may already hold. If this fails, restore the flag and stop.
 *   3. SET the password (through the user's own session).
 *   4. If step 3 fails, RESTORE the flag (best effort), so the employee is not
 *      left with no known password and no way to get a new link.
 *
 * A user with no flag just gets step 3.
 */
export async function setPasswordClearingPendingFlag(
  supabase: SupabaseClient,
  user: UserLike,
  password: string,
): Promise<SetPasswordOutcome> {
  const flagOrg = pendingPasswordOrg(user);

  if (!flagOrg) {
    const { error } = await supabase.auth.updateUser({ password });
    return error ? { ok: false, stage: "password", code: error.code } : { ok: true };
  }

  let admin: SupabaseClient;
  try {
    admin = createCortexAdminClient();
  } catch {
    return { ok: false, stage: "flag" };
  }
  const writeFlag = (value: string | null) =>
    admin.auth.admin.updateUserById(user.id, {
      app_metadata: { ...(user.app_metadata ?? {}), [PENDING_PASSWORD_KEY]: value },
    });
  const restore = async () => {
    try {
      await writeFlag(flagOrg);
    } catch {
      // best effort — nothing more we can do here
    }
  };

  // 1. Clear the flag first.
  try {
    const cleared = await writeFlag(null);
    if (cleared.error) return { ok: false, stage: "flag" };
  } catch {
    return { ok: false, stage: "flag" };
  }

  // 2. Invalidate any link already handed out (the result is discarded).
  if (!user.email) {
    await restore();
    return { ok: false, stage: "flag" };
  }
  try {
    const gen = await admin.auth.admin.generateLink({ type: "recovery", email: user.email });
    if (gen.error) {
      await restore();
      return { ok: false, stage: "flag" };
    }
  } catch {
    await restore();
    return { ok: false, stage: "flag" };
  }

  // 3. Set the password.
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    // 4. Put the flag back so the manager can still send a new link.
    await restore();
    return { ok: false, stage: "password", code: error.code };
  }
  return { ok: true };
}
