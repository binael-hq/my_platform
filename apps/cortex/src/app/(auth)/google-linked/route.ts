/**
 * Where Google sends the user back (ARCHITECTURE.md #49) — after "Continue with
 * Google" on the set-password screen (linkIdentity) or on the login screen
 * (signInWithOAuth). Both come back with a PKCE `code`.
 *
 *   1. Exchange the code for the session (the verifier is in this browser's
 *      cookies, written by the browser client when the flow started).
 *   2. Re-read the account on the SERVER (service client, never the URL). A
 *      Google identity whose email is NOT the account's email is unlinked at once
 *      (a manager holding the first-login link must not attach their own Google).
 *      With a matching Google identity, end the first-login era: clear the two
 *      flags and void any outstanding link (lib/google-link-server.ts).
 *   3. A brand-new account (a first Google sign-in, never in any org) gets a
 *      profile and a personal organization, exactly like a regular signup
 *      (lib/google-provision-core.ts, ARCHITECTURE.md #58).
 *   4. Go on to `next` (sanitised, default "/").
 *
 * Failures: a user still in the first-login era goes back to the forced
 * set-password screen with `google=failed` (or `google=mismatch`); anyone else
 * goes to `next` with nothing changed, or to /login when there is no session.
 * While the feature is off this route only redirects to /login.
 */
import { redirect } from "next/navigation";
import { getCurrentUser } from "@platform/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createCortexAdminClient } from "@/lib/supabase/admin";
import { safeRelativePath } from "@/lib/safe-next";
import { mustSetPassword } from "@/lib/pending-password";
import { GOOGLE_AUTH_ENABLED } from "@/lib/google-auth";
import { endFirstLoginWithGoogle } from "@/lib/google-link-server";
import { provisionNewAccountIfNeeded } from "@/lib/google-provision-core";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeRelativePath(url.searchParams.get("next"), "/");
  const backTo = (reason: "failed" | "mismatch") =>
    `/set-password?required=1&google=${reason}&next=${encodeURIComponent(next)}`;

  if (!GOOGLE_AUTH_ENABLED) redirect("/login");

  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect("/login");

  /** Where a failure lands: the forced screen only for a first-login account. */
  const failTo = async (reason: "failed" | "mismatch"): Promise<string> => {
    const current = await getCurrentUser(supabase);
    if (!current) return "/login?error=google";
    return mustSetPassword(current) ? backTo(reason) : next;
  };

  const code = url.searchParams.get("code");
  if (url.searchParams.get("error") || !code) redirect(await failTo("failed"));

  const exchanged = await supabase.auth.exchangeCodeForSession(code);
  if (exchanged.error) redirect(await failTo("failed"));

  const user = await getCurrentUser(supabase);
  if (!user) redirect("/login?error=google");

  let result: Awaited<ReturnType<typeof endFirstLoginWithGoogle>>;
  try {
    result = await endFirstLoginWithGoogle(createCortexAdminClient(), user.id);
  } catch {
    result = { outcome: "failed" };
  }

  if (result.outcome === "mismatch") {
    // Undo the link on the user's own session (GoTrue allows it while another
    // identity — the email one — remains). Logged if it fails; the flags stay set.
    const own = await supabase.auth.getUserIdentities();
    for (const identity of own.data?.identities ?? []) {
      if (result.identityIds.includes(identity.identity_id)) {
        const { error } = await supabase.auth.unlinkIdentity(identity);
        if (error) console.error("google-linked: could not unlink a mismatched Google identity", user.id);
      }
    }
    redirect(await failTo("mismatch"));
  }
  if (result.outcome !== "ok") redirect(await failTo("failed"));

  // A brand-new account (first Google sign-in, never in any org) gets the same
  // personal space as a regular signup (#58). On failure: sign out and say so —
  // the next Google sign-in retries (the account still has no membership).
  let provisioned: Awaited<ReturnType<typeof provisionNewAccountIfNeeded>>;
  try {
    provisioned = await provisionNewAccountIfNeeded({
      rlsDb: supabase,
      serviceDb: createCortexAdminClient(),
      userId: user.id,
    });
  } catch {
    provisioned = "failed";
  }
  if (provisioned === "failed") {
    await supabase.auth.signOut();
    redirect("/login?error=google");
  }

  redirect(next);
}
