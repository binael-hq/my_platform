"use server";

import { redirect } from "next/navigation";
import { getCurrentUser, signOut } from "@platform/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** /join for this token, built here (never from user input as a whole URL). */
function joinPath(tokenHash: string): string {
  return tokenHash ? `/join?token_hash=${encodeURIComponent(tokenHash)}` : "/join";
}

/**
 * Redeem a staff first-login link (minted by staff/login-link-core.ts).
 *
 * Runs ONLY on the employee's explicit tap (a POST), never on the GET that renders
 * /join — so a chat app's link-preview bot fetching the URL cannot burn the
 * single-use token. `verifyOtp` writes the session cookies as a side effect (same
 * as /confirm); we then land on the MANDATORY set-password screen (`required=1`
 * hides the skip link), which continues to Home ("/").
 *
 * The type is fixed to "recovery" (that is what the link mints) — the caller
 * cannot pick another OTP type. Expired / used / invalid → /login?error=expired.
 */
export async function redeemJoinLinkAction(formData: FormData): Promise<void> {
  const tokenHash = String(formData.get("token_hash") ?? "").trim();
  const supabase = await createSupabaseServerClient();
  if (!supabase || !tokenHash) redirect("/login");

  // Someone is already signed in here: never replace their session with the
  // link's — back to /join, which shows "signed in as X" (defence in depth; the
  // page doesn't offer Continue in that state).
  if (await getCurrentUser(supabase)) redirect(joinPath(tokenHash));

  const { error } = await supabase.auth.verifyOtp({
    type: "recovery",
    token_hash: tokenHash,
  });
  if (error) redirect("/login?error=expired");

  redirect("/set-password?required=1");
}

/**
 * "Sign out and continue" on /join: end the current session on this device, then
 * come back to the SAME link — which now shows the normal Continue button. The
 * token is not redeemed here.
 */
export async function signOutForJoinAction(formData: FormData): Promise<void> {
  const tokenHash = String(formData.get("token_hash") ?? "").trim();
  const supabase = await createSupabaseServerClient();
  if (supabase) await signOut(supabase);
  redirect(joinPath(tokenHash));
}
