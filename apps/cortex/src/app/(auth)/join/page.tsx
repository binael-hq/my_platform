/**
 * /join — where a staff first-login link lands (sent by a manager, e.g. on
 * WhatsApp). PUBLIC: the visitor has no session yet.
 *
 * WHY A PAGE WITH A BUTTON, NOT A REDIRECT LIKE /confirm: chat apps fetch a link
 * to build its preview. If this GET verified the one-time token, the preview bot
 * would use it up (and the employee would then count as "signed in", so the
 * manager could not even resend). So the GET only renders "Continue"; the token is
 * redeemed by the POST in actions.ts when a human taps it.
 */
import type { Metadata } from "next";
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
  return <JoinForm tokenHash={typeof tokenHash === "string" ? tokenHash : ""} />;
}
