/**
 * /join — where a staff first-login link lands (sent by a manager, e.g. on
 * WhatsApp). PUBLIC: the visitor has no session yet.
 *
 * WHY A PAGE WITH A BUTTON, NOT A REDIRECT LIKE /confirm: chat apps fetch a link
 * to build its preview. If this GET verified the one-time token, the preview bot
 * would use it up (and the employee would then count as "signed in", so the
 * manager could not even resend). So the GET only renders "Continue"; the token is
 * redeemed by the POST in actions.ts when a human taps it — and never while
 * someone is already signed in on this device (they see "signed in as X" first).
 */
import type { Metadata } from "next";
import { getCurrentUser } from "@platform/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { JoinForm } from "./JoinForm";

export const metadata: Metadata = {
  // A personal sign-in link — keep it out of any index.
  robots: { index: false, follow: false },
};

export default async function JoinPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string }>;
}) {
  const { token_hash: tokenHash } = await searchParams;
  // ALREADY SIGNED IN on this device (e.g. the manager testing the link they just
  // made): do NOT redeem — that would silently replace their session and use up
  // the employee's link. Show who is signed in, with "sign out and continue".
  const supabase = await createSupabaseServerClient();
  const current = supabase ? await getCurrentUser(supabase) : null;
  return (
    <JoinForm
      tokenHash={typeof tokenHash === "string" ? tokenHash : ""}
      signedInAs={current ? (current.email ?? "") : null}
    />
  );
}
