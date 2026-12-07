"use server";

import { getCurrentUser, signIn } from "@platform/auth";
import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { setPasswordClearingPendingFlag } from "@/lib/pending-password-server";
import { isPasswordStrong } from "@/lib/password-rules";
import type { MessageKey } from "@/i18n";

export interface ChangePasswordState {
  /** An `account.*` i18n key, or null. NEVER a raw server message. */
  error: MessageKey | null;
  /** True after a successful change — the form shows the success line and clears. */
  done: boolean;
}

/**
 * Change the signed-in user's password — only after proving the CURRENT one.
 *
 * A live session alone is not enough: an unlocked phone left on the table must
 * not let someone lock the owner out. So we re-check the current password with
 * a real sign-in for the session's own email (never an email from the form),
 * and only then call `updateUser`. That sign-in also refreshes the session,
 * which satisfies GoTrue's "recently signed in" rule if "secure password
 * change" is ever switched on.
 *
 * Validation mirrors the form (the shared password rule, the two new entries
 * match, new ≠ current):
 * the client gates the button for UX; the server never trusts that gate.
 */
export async function changePasswordAction(
  _prev: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const currentPassword = String(formData.get("currentPassword") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (!isPasswordStrong(newPassword)) return { error: "password.weak", done: false };
  if (newPassword !== confirmPassword) return { error: "account.mismatch", done: false };
  if (currentPassword.length === 0) return { error: "account.wrongCurrent", done: false };
  if (newPassword === currentPassword) return { error: "account.samePassword", done: false };

  // The access boundary: no session → /login (requireSession redirects).
  await requireSession();

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "account.notConfigured", done: false };

  const user = await getCurrentUser(supabase);
  const email = user?.email;
  if (!user || !email) return { error: "account.failed", done: false };

  // Step 1 — prove the current password.
  const check = await signIn(supabase, email, currentPassword);
  if (check.error) {
    const m = check.error.toLowerCase();
    const wrong = m.includes("invalid login credentials") || m.includes("invalid credentials");
    if (!wrong) console.error("changePasswordAction (verify) failed", check.error);
    return { error: wrong ? "account.wrongCurrent" : "account.failed", done: false };
  }

  // Step 2 — only now, set the new one.
  //   Same helper as /set-password, so a (normally unreachable — requireSession
  //   sends flagged users to /set-password) staff "no password yet" flag is also
  //   cleared here, in the safe order.
  const result = await setPasswordClearingPendingFlag(supabase, user, newPassword);
  if (!result.ok) {
    if (result.stage === "password") {
      if (result.code === "same_password") return { error: "account.samePassword", done: false };
      // GoTrue refused this password (nothing saved) — the same mapping and the
      // same message as /set-password, so both screens answer alike.
      if (result.code === "weak_password" || result.code === "validation_failed") {
        return { error: "password.weak", done: false };
      }
    }
    console.error("changePasswordAction (update) failed", result.stage);
    return { error: "account.failed", done: false };
  }

  return { error: null, done: true };
}
