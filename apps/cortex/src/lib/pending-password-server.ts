// SERVER-ONLY. Uses the service client (app_metadata + token mint).
import "server-only";

import type { SupabaseClient } from "@platform/db";
import {
  MUST_SET_PASSWORD_KEY,
  PENDING_PASSWORD_KEY,
  mustSetPassword,
  pendingPasswordOrg,
} from "@/lib/pending-password";
import { createCortexAdminClient } from "@/lib/supabase/admin";

type UserLike = {
  id: string;
  email?: string | null;
  app_metadata?: Record<string, unknown> | null;
};

export type SetPasswordOutcome =
  | { ok: true }
  /** Our own failure (flag / link-void step) — the password was NOT set. */
  | { ok: false; stage: "flag" }
  /** The password write failed (GoTrue's error code, if any). */
  | { ok: false; stage: "password"; code: string | undefined };

/**
 * Set the signed-in user's password AND end any first-login-link era (staff "no
 * password yet" flag — lib/pending-password.ts), in an order that leaves NO moment
 * where a manager can hold a working link for an account whose owner has chosen
 * a password:
 *
 *   1. CLEAR the flag, if set (fail closed: on failure stop — nothing changed).
 *      From here every new mint fails its post-mint flag re-check.
 *   2. VOID any outstanding link: mint a fresh recovery token and throw it away
 *      (GoTrue keeps ONE recovery token per user, so this replaces whatever a
 *      manager may hold). Done when the flag was set OR `alwaysVoidLinks` —
 *      /set-password passes true, so a RETRY after a step-2 failure (the flag is
 *      already gone by then) still voids before the password is written. On
 *      failure stop, without setting the password.
 *   3. SET the password (the user's own session).
 *   4. Only AFTER it is saved, clear the MUST-SET flag (lib/pending-password.ts),
 *      which is what keeps sending the user to /set-password. A rejected or
 *      failed save leaves it set, so the user cannot wander into the app without
 *      a password. If this clear fails we report failure: the user retries, gets
 *      `same_password` (= success) and the clear is attempted again.
 *
 * THE FLAG IS NEVER RESTORED (owner's decision, security over convenience): any
 * restore could race a parallel request that already saved a password and put
 * the flag back on an account that has one. After a failure the user is still
 * signed in on the form and simply retries — and the MUST-SET flag (step 4)
 * keeps them there until a save succeeds.
 */
export async function setPasswordClearingPendingFlag(
  supabase: SupabaseClient,
  user: UserLike,
  password: string,
  options: { alwaysVoidLinks?: boolean } = {},
): Promise<SetPasswordOutcome> {
  const flagged = pendingPasswordOrg(user) !== null;
  const mustSet = mustSetPassword(user);
  const voidLinks = flagged || options.alwaysVoidLinks === true;

  if (voidLinks) {
    let admin: SupabaseClient;
    try {
      admin = createCortexAdminClient();
    } catch {
      return { ok: false, stage: "flag" };
    }

    // 1. Clear the flag (writes ONLY that key; GoTrue merges app_metadata per
    //    top-level key and drops a key sent as null).
    if (flagged) {
      try {
        const cleared = await admin.auth.admin.updateUserById(user.id, {
          app_metadata: { [PENDING_PASSWORD_KEY]: null },
        });
        if (cleared.error) return { ok: false, stage: "flag" };
      } catch {
        return { ok: false, stage: "flag" };
      }
    }

    // 2. Void any link already handed out (the new token is discarded unseen).
    if (!user.email) return { ok: false, stage: "flag" };
    try {
      const gen = await admin.auth.admin.generateLink({ type: "recovery", email: user.email });
      if (gen.error) return { ok: false, stage: "flag" };
    } catch {
      return { ok: false, stage: "flag" };
    }
  }

  // 3. Set the password. In a forced (must-set) flow `same_password` means an
  //    earlier attempt already saved it — success.
  const { error } = await supabase.auth.updateUser({ password });
  if (error && !(mustSet && error.code === "same_password")) {
    return { ok: false, stage: "password", code: error.code };
  }

  // 4. Saved — only now release the forced redirect.
  if (mustSet) {
    try {
      const admin = createCortexAdminClient();
      const released = await admin.auth.admin.updateUserById(user.id, {
        app_metadata: { [MUST_SET_PASSWORD_KEY]: null },
      });
      if (released.error) return { ok: false, stage: "flag" };
    } catch {
      return { ok: false, stage: "flag" };
    }
  }
  return { ok: true };
}
