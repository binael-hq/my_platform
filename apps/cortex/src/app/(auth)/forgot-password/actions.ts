"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getBaseUrl } from "@/lib/base-url";
import type { MessageKey } from "@/i18n";

export interface ForgotPasswordState {
  /** True once a request was handled — the form then shows the neutral "sent" line. */
  sent: boolean;
  /** Only `forgotPassword.notConfigured` (an operator problem). Never a raw message. */
  error: MessageKey | null;
}

/**
 * Ask GoTrue to email a password-reset link.
 *
 * NO ACCOUNT ENUMERATION. Whatever happens — the address is registered or not,
 * GoTrue succeeds, rate-limits or fails — the user sees the same neutral "if
 * that email is registered, we sent a link" line. A different answer for a
 * missing address would tell anyone who is registered. Real failures go to the
 * server log only. The single exception is a missing Supabase env, which says
 * nothing about any user.
 *
 * THE LINK. `redirectTo` is this deployment's own `/confirm` (no query string —
 * /confirm defaults `next` to /set-password, and the email template appends
 * `?token_hash=…&type=recovery` to it). It must be in Supabase's allowed
 * Redirect URLs, or GoTrue falls back to the Site URL. The email template must
 * build the `token_hash` link /confirm expects — see ARCHITECTURE.md #31's door
 * and the forgot-password note in docs/Cortex-Roadmap.md.
 */
export async function requestPasswordResetAction(
  _prev: ForgotPasswordState,
  formData: FormData,
): Promise<ForgotPasswordState> {
  const email = String(formData.get("email") ?? "").trim();

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { sent: false, error: "forgotPassword.notConfigured" };

  // An empty or obviously malformed address can't receive mail; skip the call
  // but answer exactly as for a real one.
  if (email.includes("@")) {
    const redirectTo = `${await getBaseUrl()}/confirm`;
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) console.error("requestPasswordResetAction failed", error.message);
  }

  return { sent: true, error: null };
}
