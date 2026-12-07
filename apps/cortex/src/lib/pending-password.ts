/**
 * The "has not chosen a password yet" flag on a staff account (ARCHITECTURE.md #42).
 *
 * Stored in the auth user's `app_metadata` — which ONLY the service role can write
 * (a user cannot set or clear it themselves) — as the id of the org whose manager
 * created the account through the staff tool:
 *   app_metadata.cortex_pending_password_org = "<org id>"
 *
 * - SET by staff `add_member`, only for an account that add just CREATED
 *   (tools/staff/login-link-core.ts → markPendingPasswordCore).
 * - While set: that org's manager may mint first-login links, and every app entry
 *   (`requireSession`) sends the user to `/set-password` with no skip.
 * - CLEARED by `setPasswordAction` once they choose a password — from then on no
 *   link can ever be minted for the account.
 *
 * Read from `supabase.auth.getUser()` (a fresh server read, not the JWT), so a
 * cleared flag takes effect on the very next request.
 */
export const PENDING_PASSWORD_KEY = "cortex_pending_password_org";

/** The org id the flag names, or null when the user has no pending password. */
export function pendingPasswordOrg(
  user: { app_metadata?: Record<string, unknown> | null } | null | undefined,
): string | null {
  const value = user?.app_metadata?.[PENDING_PASSWORD_KEY];
  return typeof value === "string" && value !== "" ? value : null;
}
