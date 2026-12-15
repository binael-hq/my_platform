/**
 * OTP CONFIRM DOOR — GET /confirm.
 *
 * Where an emailed auth link lands. Supabase builds the link from the local
 * stack's `site_url` (config.toml) as `<site>/confirm?token_hash=…&type=…`; this
 * handler exchanges that one-time hash for a real session, then forwards to the
 * screen the flow wants (`next`, default /set-password — the recovery flow).
 *
 * The exchange is `verifyOtp`: on success the SSR client (createServerDbClient's
 * cookie adapter) writes the session cookies itself as a side effect of the call,
 * so there is nothing to persist here — we just redirect. On any failure (missing
 * params, no Supabase env, an expired or already-used hash) we send the user back
 * to /login; the expired case carries `?error=expired` so the login page can say
 * so, quietly, above the form.
 *
 * A magic link (type=magiclink / email) is the "confirm your email" link of
 * ARCHITECTURE.md #59: it defaults `next` to "/?email=confirmed" and, with the
 * feature on, clears the account's "confirm within 7 days" key.
 *
 * `type` defaults to "recovery" (the password-reset link) and is validated against
 * the set of email OTP types — an unknown value falls back to "recovery" rather
 * than reaching GoTrue. `next` is sanitised to a same-origin relative path (via the
 * shared {@link safeRelativePath}, which ACCEPTS a query string like
 * "/set-password?next=/tools/questionnaire" while still rejecting off-site targets)
 * so the confirm link can never be turned into an open redirect.
 */
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeRelativePath } from "@/lib/safe-next";
import { getCurrentUser } from "@platform/auth";
import { EMAIL_CONFIRM_ENABLED } from "@/lib/email-confirm";
import { markEmailConfirmed } from "@/lib/email-confirm-server";

/** The email OTP types GoTrue accepts for a token-hash verification. Declared
 * locally (a plain string union) so the app never imports @supabase/* directly —
 * that dependency lives only in @platform/db. */
const EMAIL_OTP_TYPES = [
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
] as const;
type EmailOtpType = (typeof EMAIL_OTP_TYPES)[number];

export async function GET(request: Request) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const rawType = url.searchParams.get("type");
  const type: EmailOtpType = EMAIL_OTP_TYPES.includes(rawType as EmailOtpType)
    ? (rawType as EmailOtpType)
    : "recovery";

  // Where to go when `next` is absent or off-site: the recovery screen, except
  // for the "confirm your email" link (#59, a magic link), which goes Home.
  const isEmailCheck = type === "magiclink" || type === "email";
  const next = safeRelativePath(
    url.searchParams.get("next"),
    isEmailCheck ? "/?email=confirmed" : "/set-password",
  );

  const supabase = await createSupabaseServerClient();
  // No env, or no hash to verify — nothing to do but send them to sign in.
  if (!supabase || !tokenHash) {
    redirect("/login");
  }

  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) {
    // Expired / already-used / invalid hash — back to login with a quiet notice.
    redirect("/login?error=expired");
  }

  // #59 — the link proved the mailbox: clear "confirm within 7 days" (a no-op
  // when the feature is off or the account has nothing to confirm).
  if (isEmailCheck && EMAIL_CONFIRM_ENABLED) {
    const user = await getCurrentUser(supabase);
    if (user) await markEmailConfirmed(user);
  }

  // Success: the SSR client already wrote the session cookies. Move on.
  redirect(next);
}
