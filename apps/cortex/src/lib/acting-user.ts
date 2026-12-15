/**
 * THE ONE PLACE the server decides "who is acting, and may they act"
 * (ARCHITECTURE.md #67). Every server action, page and route that acts for the
 * signed-in user resolves them here — directly, or through requireSession(),
 * which calls this first. ESLint forbids importing `getCurrentUser` anywhere
 * else in the app except a short allowlist (eslint.config.mjs), so a new action
 * cannot skip it by accident.
 *
 * WHAT IT ENFORCES TODAY: "confirm your email within 7 days" (#59). Only with
 * NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED=true (see lib/email-confirm.ts): past the 7
 * days, an unconfirmed self-signup is sent to /verify-email by EVERY action and
 * page — joining through an invite link /i/<code> included — not only by the
 * screens. Flag off → emailConfirmOverdue() is always false and nothing changes.
 *
 * WHAT STAYS OPEN for such a user (they do not come through here):
 *   - confirming: the link's /confirm route;
 *   - "send the link again": app/(auth)/verify-email/actions.ts;
 *   - signing out: profile/actions.ts, the invite page's and /join's sign-out;
 *   - signing in at all (login, /join's first-login link, Google): signing in is
 *     not acting — the next page or action they reach comes through here.
 *
 * NOT COVERED: a call straight to the database with the user's own token
 * (PostgREST). That would need the rule in RLS (a migration); see #67.
 */
import "server-only";

import { redirect } from "next/navigation";
import type { SupabaseClient } from "@platform/db";
import { getCurrentUser } from "@platform/auth";
import { emailConfirmOverdue } from "@/lib/email-confirm";

type User = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

/** Where a user who may not act is sent. */
export const VERIFY_EMAIL_PATH = "/verify-email";

/**
 * Stop here (redirect to /verify-email) if this user may not act. In a server
 * action, the redirect ends the action before it does anything.
 */
export function assertMayAct(user: Parameters<typeof emailConfirmOverdue>[0]): void {
  if (emailConfirmOverdue(user)) redirect(VERIFY_EMAIL_PATH);
}

/**
 * The signed-in user (a fresh server read), or null when nobody is signed in —
 * after assertMayAct. Use this wherever the app would call getCurrentUser.
 */
export async function getActingUser(supabase: SupabaseClient): Promise<User | null> {
  const user = await getCurrentUser(supabase);
  if (user) assertMayAct(user);
  return user;
}
