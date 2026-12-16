"use server";

import { redirect } from "next/navigation";
import { getActingUser } from "@/lib/acting-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeRelativePath } from "@/lib/safe-next";
import { setPasswordClearingPendingFlag } from "@/lib/pending-password-server";
import type { MessageKey } from "@/i18n";
import { isPasswordStrong } from "@/lib/password-rules";

export interface SetPasswordState {
  /** A `setPassword.*` / `password.*` i18n key, or null. NEVER a raw server message — same rule
   * as login/signup: the raw GoTrue text is untranslated and developer-facing. */
  error: MessageKey | null;
  /** Set on success: where to go. The form leaves with a FULL page load
   * (ARCHITECTURE.md #81), never a server redirect from this action. */
  to?: string;
}

/**
 * Set (or reset) the signed-in user's password, then land on `next` (default Home).
 *
 * RETURNS THE LANDING, NOT redirect() (ARCHITECTURE.md #81, the same fix as
 * login's #78): when `next` itself redirects on the server (requireSession() →
 * /no-organization, /verify-email…), Next 16's client router turns the
 * action's redirect + that second one into a hard navigation thrown inside its
 * render — React #310, "This page couldn't load". The form does a full load.
 *
 * REQUIRES A SESSION. The recovery link already established one at /confirm
 * (verifyOtp wrote the cookies), so `updateUser({ password })` acts on that
 * authenticated user. If there is somehow no user — the link never ran, or the
 * session lapsed — we redirect to /login rather than attempting the write.
 *
 * Server-side validation MIRRORS the form's (the shared password rule, the two fields match): the
 * client gates the submit for UX, and the server never trusts that gate. On a
 * GoTrue failure we return the generic key; the raw error never reaches the client.
 */
export async function setPasswordAction(
  _prev: SetPasswordState,
  formData: FormData,
): Promise<SetPasswordState> {
  const password = String(formData.get("password") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");
  // Re-sanitise the form's `next` — NEVER trust the hidden field; the same rule and
  // default the page used. Absent/off-site → "/".
  const next = safeRelativePath(String(formData.get("next") ?? ""), "/");

  // Defence in depth — the form validates these too, but never trust the client.
  if (!isPasswordStrong(password)) return { error: "password.weak" };
  if (password !== confirmPassword) return { error: "setPassword.mismatch" };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "setPassword.notConfigured" };

  // getUser guard: no session -> back to login (the recovery link must run first).
  const user = await getActingUser(supabase);
  if (!user) redirect("/login");

  // Sets the password; for a staff account flagged "no password yet" it also
  // clears the flag FIRST, and (always, on this screen) voids any outstanding
  // link before the password is written — see lib/pending-password-server.ts.
  // The flag is never restored; on failure the user stays here and retries.
  const result = await setPasswordClearingPendingFlag(supabase, user, password, {
    alwaysVoidLinks: true,
  });
  if (!result.ok) {
    // The password already equals what they typed (e.g. an earlier attempt saved
    // it but its answer was lost) — that IS success here: continue.
    if (result.stage === "password" && result.code === "same_password") return { error: null, to: next };
    // GoTrue refused this password (nothing saved) — say so; they pick another.
    if (
      result.stage === "password" &&
      (result.code === "weak_password" || result.code === "validation_failed")
    ) {
      return { error: "password.weak" };
    }
    return { error: "setPassword.failed" };
  }

  // Password set; the session is live. Land on `next` (the invite chain points it at
  // the questionnaire); default "/" behaves exactly as the old sign-in flows did.
  return { error: null, to: next };
}
