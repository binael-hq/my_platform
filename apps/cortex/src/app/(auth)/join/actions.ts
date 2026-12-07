"use server";

import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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

  const { error } = await supabase.auth.verifyOtp({
    type: "recovery",
    token_hash: tokenHash,
  });
  if (error) redirect("/login?error=expired");

  redirect("/set-password?required=1");
}
