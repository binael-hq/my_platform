/**
 * Account deletion with a 30-day grace period (ARCHITECTURE.md #56). Pure, no
 * imports — read by the account screen (server + client) and the admin tool.
 *
 * A REQUEST, not a deletion: the account keeps working for DELETION_GRACE_DAYS,
 * the user can sign in and cancel at any time in "החשבון שלי", and nothing is
 * removed. The real deletion after the grace period is NOT built yet — it is a
 * written plan (the PR description / ARCHITECTURE.md #56).
 *
 * Stored in the auth user's `app_metadata` — which ONLY the service role can
 * write — as the ISO time of the request:
 *   app_metadata.cortex_deletion_requested_at = "2026-12-10T18:00:00.000Z"
 * Cleared (set to null; GoTrue merges app_metadata per key) by a cancel. No
 * migration: the same mechanism as the pending-password flags (#42).
 */
export const DELETION_REQUESTED_KEY = "cortex_deletion_requested_at";

/** Days between the request and the (future) real deletion. */
export const DELETION_GRACE_DAYS = 30;

/** When the user asked for deletion (ISO), or null when no request is pending. */
export function deletionRequestedAt(
  user: { app_metadata?: Record<string, unknown> | null } | null | undefined,
): string | null {
  const value = user?.app_metadata?.[DELETION_REQUESTED_KEY];
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
}

/** The day the account is due for deletion: the request + the grace period (ISO). */
export function deletionDueAt(requestedAt: string): string {
  return new Date(Date.parse(requestedAt) + DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000).toISOString();
}
