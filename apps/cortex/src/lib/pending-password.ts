/**
 * The "has not chosen a password yet" flags on a staff account (ARCHITECTURE.md #42)
 * — and, the same pair, on a candidate portal account (#44: set by
 * tools/candidates/invite-core.ts at provisioning, with the candidate's isolated
 * child org as the links-flag value; a recruiter's "send again" needs it).
 * Pure, no imports — invite-core.ts reaches it by relative path from a harness.
 *
 * TWO flags, on purpose — they are cleared at DIFFERENT moments:
 *   - LINKS flag (`cortex_pending_password_org`, below): allows first-login links.
 *     Cleared BEFORE the password is written (security: no link may outlive it).
 *   - MUST-SET flag (`cortex_must_set_password: true`): forces /set-password on
 *     every app entry. Cleared only AFTER the password is actually saved — so a
 *     rejected password (or any failure) keeps the employee on that screen. It
 *     grants no power (it only redirects), so keeping it is always safe.
 *
 * Stored in the auth user's `app_metadata` — which ONLY the service role can write
 * (a user cannot set or clear it themselves) — as the id of the org whose manager
 * created the account through the staff tool:
 *   app_metadata.cortex_pending_password_org = "<org id>"
 *
 * - SET by staff `add_member`, only for an account that add just CREATED
 *   (tools/staff/login-link-core.ts → markPendingPasswordCore).
 * - While set: that org's manager may mint first-login links.
 * - CLEARED when they save a password (lib/pending-password-server.ts) — from
 *   then on no link can ever be minted for the account.
 *
 * Read from `supabase.auth.getUser()` (a fresh server read, not the JWT), so a
 * cleared flag takes effect on the very next request.
 */
export const PENDING_PASSWORD_KEY = "cortex_pending_password_org";

/** Forces /set-password until a password is SAVED (see the header). */
export const MUST_SET_PASSWORD_KEY = "cortex_must_set_password";

/**
 * CANDIDATE accounts only: the id of the candidate RECORD (public.candidates.id)
 * whose invite created the account. Written once by the service role at
 * provisioning and never cleared. A recruiter's resend requires it to equal the
 * record being resent — `candidates.candidate_user_id` is writable by any
 * recruiter (RLS, no column guard), so without this binding a recruiter could
 * point a record at ANY account still waiting for its first password (e.g. a new
 * staff member elsewhere) and mint a link for it. A staff account never has it.
 */
export const CANDIDATE_RECORD_KEY = "cortex_candidate_record";

/** The candidate record id an account is bound to, or null (not a candidate account). */
export function candidateRecordOf(
  user: { app_metadata?: Record<string, unknown> | null } | null | undefined,
): string | null {
  const value = user?.app_metadata?.[CANDIDATE_RECORD_KEY];
  return typeof value === "string" && value !== "" ? value : null;
}

/** The org id the flag names, or null when the user has no pending password. */
export function pendingPasswordOrg(
  user: { app_metadata?: Record<string, unknown> | null } | null | undefined,
): string | null {
  const value = user?.app_metadata?.[PENDING_PASSWORD_KEY];
  return typeof value === "string" && value !== "" ? value : null;
}

/** Whether the user must be sent to /set-password (either flag is set). */
export function mustSetPassword(
  user: { app_metadata?: Record<string, unknown> | null } | null | undefined,
): boolean {
  return pendingPasswordOrg(user) !== null || user?.app_metadata?.[MUST_SET_PASSWORD_KEY] === true;
}
