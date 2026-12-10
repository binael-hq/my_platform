/**
 * Where Google sends the user back (ARCHITECTURE.md #49) — after "Continue with
 * Google" on the set-password screen (linkIdentity) or on the login screen
 * (signInWithOAuth). Both come back with a PKCE `code`.
 *
 *   1. Exchange the code for the session (the verifier is in this browser's
 *      cookies, written by the browser client when the flow started).
 *   2. If the account now has a Google identity — re-read on the SERVER with the
 *      service client, never taken from the URL — end the first-login era: clear
 *      the two flags and void any outstanding link (lib/google-link-server.ts).
 *   3. Go on to `next` (sanitised, default "/").
 *
 * Any failure (Google refused, the code is bad, the identity is missing, a write
 * failed) goes back to /set-password with `google=failed` when there is a
 * session, or to /login otherwise. Nothing here runs while the feature is off:
 * no button starts the flow, and a stray hit just signs nothing in.
 */
import { redirect } from "next/navigation";
import { getCurrentUser } from "@platform/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createCortexAdminClient } from "@/lib/supabase/admin";
import { safeRelativePath } from "@/lib/safe-next";
import { GOOGLE_AUTH_ENABLED } from "@/lib/google-auth";
import { endFirstLoginWithGoogle } from "@/lib/google-link-server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeRelativePath(url.searchParams.get("next"), "/");
  const back = `/set-password?required=1&google=failed&next=${encodeURIComponent(next)}`;

  if (!GOOGLE_AUTH_ENABLED) redirect("/login");

  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect("/login");

  const code = url.searchParams.get("code");
  if (url.searchParams.get("error") || !code) {
    // Google (or the user) cancelled. Back to where they were, still signed in.
    redirect((await getCurrentUser(supabase)) ? back : "/login?error=google");
  }

  const exchanged = await supabase.auth.exchangeCodeForSession(code);
  if (exchanged.error) {
    redirect((await getCurrentUser(supabase)) ? back : "/login?error=google");
  }

  const user = await getCurrentUser(supabase);
  if (!user) redirect("/login?error=google");

  let outcome: "ok" | "noGoogle" | "failed";
  try {
    outcome = await endFirstLoginWithGoogle(createCortexAdminClient(), user.id);
  } catch {
    outcome = "failed";
  }
  if (outcome !== "ok") redirect(back);

  redirect(next);
}
