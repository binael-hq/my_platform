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

/** GoTrue error codes that mean "the password was refused, nothing was saved". */
const REJECTED_PASSWORD_CODES: ReadonlySet<string> = new Set([
  "weak_password",
  "validation_failed",
]);

export type SetPasswordOutcome =
  | { ok: true }
  /** Our own failure (flag/token step) — nothing was changed. */
  | { ok: false; stage: "flag" }
  /** The password write failed. The flag was restored only for a definite
   * rejection (REJECTED_PASSWORD_CODES); on an unclear error it stays cleared. */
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
 *   4. If step 3 fails, RESTORE the flag ONLY when GoTrue clearly REJECTED the
 *      password (nothing was saved) — so the employee can still get a new link.
 *      SECURITY OVER CONVENIENCE: on any unclear error (timeout, 5xx — the
 *      password may have been saved) the flag stays cleared, because restoring
 *      it on an account that HAS a password would let a manager mint a working
 *      link again. The employee stays on the form, signed in, and can retry.
 *      `same_password` counts as SUCCESS here: nobody can type the random temp
 *      password, so it means a parallel request (second tab / retry) already set
 *      this very password.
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
  // Writes ONLY the flag key — GoTrue merges app_metadata per top-level key (and
  // drops a key sent as null), so no stale copy of other keys is written back.
  const writeFlag = (value: string | null) =>
    admin.auth.admin.updateUserById(user.id, {
      app_metadata: { [PENDING_PASSWORD_KEY]: value },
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
    if (error.code === "same_password") return { ok: true };
    // 4. Restore only on a definite rejection; otherwise fail closed (see above).
    if (error.code !== undefined && REJECTED_PASSWORD_CODES.has(error.code)) await restore();
    return { ok: false, stage: "password", code: error.code };
  }
  return { ok: true };
}
