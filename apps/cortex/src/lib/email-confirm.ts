/**
 * Confirm your email within 7 days (ARCHITECTURE.md #59). Pure: client + server.
 *
 * OFF unless `NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED` is exactly "true" at BUILD time.
 * Off → nothing is stamped, nothing is shown, nothing is enforced: the app
 * behaves exactly as before.
 *
 * WHO: only a SELF-SERVICE signup made while the feature is on. Such an account
 * gets `app_metadata.cortex_email_confirm_since = <ISO>` (service role only). Every
 * account WITHOUT the key is treated as confirmed: existing users, employees a
 * manager adds, candidates, a first Google sign-in (Google already verified the
 * address) — and never an employee added by phone (`@staff.binael.co`, #48: no
 * mailbox), who is excluded here even if a key were present.
 *
 * WHAT:
 *   - days 0–7: the user is in the app at once and sees a reminder strip;
 *   - after 7 days: requireSession() sends them to /verify-email until they
 *     confirm (a resend button and sign-out are there).
 * Confirming = opening the sign-in link we email them (a GoTrue magic link,
 * through /confirm); /confirm then clears the key. GoTrue's own "Confirm email"
 * setting does not apply: our accounts are created already confirmed.
 */
import { isInternalStaffEmail } from "./staff-email";

export const EMAIL_CONFIRM_ENABLED = process.env.NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED === "true";

export const EMAIL_CONFIRM_KEY = "cortex_email_confirm_since";

/** Days in the app before confirming becomes required. */
export const EMAIL_CONFIRM_GRACE_DAYS = 7;

const DAY = 24 * 60 * 60 * 1000;

type UserLike = {
  email?: string | null;
  app_metadata?: Record<string, unknown> | null;
} | null | undefined;

/** When the confirmation became due-from (ISO), or null: nothing to confirm. */
export function emailConfirmSince(user: UserLike): string | null {
  if (!EMAIL_CONFIRM_ENABLED || !user || isInternalStaffEmail(user.email)) return null;
  const v = user.app_metadata?.[EMAIL_CONFIRM_KEY];
  return typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null;
}

/** Whole days left before confirming is required (0 = due now), or null. */
export function emailConfirmDaysLeft(user: UserLike, now: number = Date.now()): number | null {
  const since = emailConfirmSince(user);
  if (!since) return null;
  const left = Date.parse(since) + EMAIL_CONFIRM_GRACE_DAYS * DAY - now;
  return Math.max(0, Math.ceil(left / DAY));
}

/** The grace period is over and the email is still not confirmed. */
export function emailConfirmOverdue(user: UserLike, now: number = Date.now()): boolean {
  const since = emailConfirmSince(user);
  return since !== null && now - Date.parse(since) >= EMAIL_CONFIRM_GRACE_DAYS * DAY;
}
