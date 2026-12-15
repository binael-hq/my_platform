/**
 * A brand-new account that arrived through "Continue with Google" gets the same
 * personal space as a regular signup (ARCHITECTURE.md #58).
 *
 * WHY: GoTrue creates the auth user on a first Google sign-in, but nothing else —
 * no profile row, no organization — so requireSession() sent such a user to
 * "/no-organization". Regular signup (signupAction → signUpWithNewOrganization)
 * provisions both: a `users` profile and an organization named after the user
 * (Model A), with the user as its Admin.
 *
 * WHEN: only for an account with NO membership rows at all — removed ones
 * included (service client) — i.e. one that was never provisioned. Anyone who
 * ever belonged to an org (a regular user, an employee added by a manager, a
 * candidate) is left alone. Idempotent: a second call finds the membership and
 * does nothing; the profile insert ignores an existing row.
 *
 * HOW: the profile row through the service client, then the SAME seam the
 * "create organization" screen uses — `createOrganizationForCurrentUser` (the
 * user's own RLS client for the identity, the service client for the inserts),
 * which also refuses a second org with the same name for this user.
 *
 * FRAMEWORK-FREE ON PURPOSE (no `next/*`, no "server-only", no "@/" imports): the
 * clients are injected, so a harness can run it. Server-only in practice — the
 * service client holds the secret key.
 */
import type { SupabaseClient } from "@platform/db";
import { createOrganizationForCurrentUser } from "@platform/auth";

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
  /** The signed-in user's own (RLS) client — the identity for the org seam. */
  rlsDb: SupabaseClient;
  /** Service role: the membership check and the inserts. */
  serviceDb: SupabaseClient;
  userId: string;
}): Promise<ProvisionOutcome> {
  const { rlsDb, serviceDb, userId } = deps;

  const any = await serviceDb.from("memberships").select("id").eq("user_id", userId).limit(1);
  if (any.error) return "failed";
  if ((any.data ?? []).length > 0) return "notNeeded";

  const fresh = await serviceDb.auth.admin.getUserById(userId);
  const user = fresh.data?.user;
  if (fresh.error || !user || !user.email) return "failed";
  const displayName = displayNameFor(user);

  // 1) Profile row (as signup's step 4). An existing row is fine.
  const profile = await serviceDb
    .from("users")
    .upsert(
      { id: userId, email: user.email.toLowerCase(), display_name: displayName },
      { onConflict: "id", ignoreDuplicates: true },
    );
  if (profile.error) {
    console.error("google provision (profile)", profile.error.message);
    return "failed";
  }

  // 2) The personal space: an org named after the user, the user its Admin.
  const org = await createOrganizationForCurrentUser(rlsDb, serviceDb, {
    organizationName: displayName,
  });
  if (org.error) {
    console.error("google provision (org)", org.error);
    return "failed";
  }
  return "provisioned";
}
