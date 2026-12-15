"use server";

/**
 * The invite page's two actions (ARCHITECTURE.md #56). Both run ONLY on a tap
 * (a POST) — never on the GET that renders /i/<code> — so a chat app's
 * link-preview bot opening the link can never join anyone or use it up.
 *
 * WHY NOT requireSession() AND NOT runIntentAction: a newcomer who just signed
 * up through the link belongs to no org yet, and requireSession() sends a user
 * with no org to /no-organization — they could never join. So identity comes from
 * getCurrentUser alone (exactly like /login), the RLS server client carries the
 * user's own JWT, and `join_invite_link` checks everything itself as that user.
 * The join is platform data (a membership), not a tool's data, so it does not go
 * through the intent door, and no `ai_log` row is written: the code never reaches
 * the log at all. (#41's ai_log trigger stays the second lock.)
 *
 * The code is a secret: never logged, never put in a message. The only thing the
 * form sends is the code; the user's id never comes from the form.
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { signOut } from "@platform/auth";
import { getActingUser } from "@/lib/acting-user";
import type { MessageKey } from "@/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ORG_COOKIE } from "@/lib/cookies";
import { mustSetPassword } from "@/lib/pending-password";
import { landingAfterSignIn } from "@/lib/post-auth-next";
import {
  inviteAuthHref,
  invitePath,
  isInviteCode,
  joinErrorKey,
  joinModeFromForm,
} from "@/lib/invite-links";
import { joinInviteCore } from "@/lib/invite-join-core";

export interface JoinInviteState {
  /** An `invite.*` key, or null. Never a raw database message. */
  error: MessageKey | null;
}

/** Same lifetime and attributes as the client-side org switch (lib/cookies.ts). */
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * "Continue": join through the link as the signed-in user, make the list's org
 * the active one (like switching org), and open the list. Not signed in → the
 * login screen, coming back here after. Already a member → straight to the list
 * (the database answers success and does not use the link up).
 * With mode=memberOnly (the "already joined" button) nothing is ever joined or
 * used: see joinInviteCore.
 */
export async function joinInviteAction(
  _prev: JoinInviteState,
  formData: FormData,
): Promise<JoinInviteState> {
  const code = formData.get("code");
  if (!isInviteCode(code)) return { error: "invite.invalid" };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "invite.errorFailed" };

  // getActingUser (#65): past the 7 days without confirming the email, joining
  // is refused like every other action — the user is sent to /verify-email.
  const user = await getActingUser(supabase);
  if (!user) redirect(inviteAuthHref(code, "login"));

  // A staff account with no password yet: choose one first, then come back here
  // (requireSession would send it there anyway on the next screen, without next).
  if (mustSetPassword(user)) redirect(landingAfterSignIn(user, invitePath(code)));

  // "Already joined? Open the list" sends mode=memberOnly: then the server only
  // ever calls the READ-ONLY open_invite_as_member — no join, no used link —
  // and a non-member gets the one "no longer valid" line.
  const result = await joinInviteCore(supabase, code, joinModeFromForm(formData.get("mode")));
  if (!result.ok) {
    if (result.notAuthenticated) redirect(inviteAuthHref(code, "login"));
    // The kind only — never the code.
    console.error("joinInviteAction failed:", result.code ?? "unexpected");
    return { error: joinErrorKey(result.code) };
  }

  // The list's org becomes the active org — the same cookie the org switcher
  // writes. requireSession() only trusts it after matching it against the user's
  // own memberships, and the user is a member now.
  (await cookies()).set(ORG_COOKIE, result.orgId, {
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
    sameSite: "lax",
  });
  redirect(result.destination);
}

/**
 * "Sign out" on the invite page (someone else is signed in on this device):
 * end that session, then come back to the SAME link, which now offers sign in /
 * sign up. The link is not used here.
 */
export async function signOutForInviteAction(formData: FormData): Promise<void> {
  const code = formData.get("code");
  const supabase = await createSupabaseServerClient();
  if (supabase) await signOut(supabase);
  redirect(isInviteCode(code) ? invitePath(code) : "/login");
}
