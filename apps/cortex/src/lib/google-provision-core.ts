/**
 * Every account that arrives through "Continue with Google" has a personal space,
 * like a regular signup (ARCHITECTURE.md #58, #64).
 *
 * WHY: GoTrue creates the auth user on a first Google sign-in, but nothing else —
 * no profile row, no organization. Regular signup provisions both.
 *
 * WHEN (#64): whenever the account has NO PERSONAL SPACE — not "no membership at
 * all", so an employee who was removed from their business, or an older account,
 * gets one too. Idempotent: a second call finds the space and does nothing; the
 * profile insert ignores an existing row.
 *
 * HOW: the profile row through the service client (only if missing), then
 * `ensurePersonalOrganization` (@platform/auth) — the one function every path
 * uses to make the space.
 *
 * FRAMEWORK-FREE ON PURPOSE (no `next/*`, no "server-only", no "@/" imports): the
 * client is injected, so a harness can run it. Server-only in practice — the
 * service client holds the secret key.
 */
import type { SupabaseClient } from "@platform/db";
import { ensurePersonalOrganization } from "@platform/auth";

export type ProvisionOutcome = "provisioned" | "notNeeded" | "failed";

/** The name a Google account brings, else the email's local part (as signup). */
export function displayNameFor(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): string {
  const meta = user.user_metadata ?? {};
  for (const key of ["full_name", "name"]) {
    const v = meta[key];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 100);
  }
  const email = (user.email ?? "").trim();
  return email.split("@")[0] || email || "Cortex";
}

export async function provisionNewAccountIfNeeded(deps: {
  /** Service role: the profile check, the profile insert and the space. */
  serviceDb: SupabaseClient;
  userId: string;
}): Promise<ProvisionOutcome> {
  const { serviceDb, userId } = deps;

  // 1) Profile row (as signup's step 4), only if missing — never touch an
  //    existing one (the user may have renamed themselves).
  const has = await serviceDb.from("users").select("id").eq("id", userId).maybeSingle();
  if (has.error) return "failed";
  if (!has.data) {
    const fresh = await serviceDb.auth.admin.getUserById(userId);
    const user = fresh.data?.user;
    if (fresh.error || !user || !user.email) return "failed";
    const profile = await serviceDb
      .from("users")
      .upsert(
        { id: userId, email: user.email.toLowerCase(), display_name: displayNameFor(user) },
        { onConflict: "id", ignoreDuplicates: true },
      );
    if (profile.error) {
      console.error("google provision (profile)", profile.error.message);
      return "failed";
    }
  }

  // 2) The personal space (named after the user, the user its only Admin).
  const space = await ensurePersonalOrganization(serviceDb, userId);
  if (space.error) {
    console.error("google provision (personal space)", space.error);
    // Someone who already belongs to an org can still use the app (and
    // requireSession retries the space); only an account with nowhere to go
    // is a failure. Also keeps Google working before migration 20261215000009.
    const any = await serviceDb
      .from("memberships")
      .select("id")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .limit(1);
    return !any.error && (any.data ?? []).length > 0 ? "notNeeded" : "failed";
  }
  return space.created ? "provisioned" : "notNeeded";
}
