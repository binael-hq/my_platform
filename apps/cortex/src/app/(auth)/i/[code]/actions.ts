"use server";

/**
 * The invite page's two actions (ARCHITECTURE.md #63). Both run ONLY on a tap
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
import { redirect } from "next/navigation";
import { getCurrentUser, signOut } from "@platform/auth";
import type { MessageKey } from "@/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { installApp } from "@/lib/installed-apps.actions";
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

/**
 * "Continue": join through the link as the signed-in user and open the list in
 * place — the active org stays what it was (#63). Not signed in → the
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

  const user = await getCurrentUser(supabase);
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

  // The active org is NOT changed (ARCHITECTURE.md #63): a list is never the
  // active org. The joiner stays in their own space, and the list opens in place
  // in the shopping tool, which reads lists from every org (#40). With no
  // ORG_COOKIE yet, requireSession() keeps its usual default (the earliest
  // membership — the joiner's own space, which is older than the list). Only a
  // person whose ONLY org is this list ends up in it — there is nowhere else.
  //
  // So the list can be found again later, the tool is also added to the
  // joiner's CURRENT space (per person, idempotent; the join already installed
  // it in the list's org). Best effort: a failure here must not undo or hide a
  // join that succeeded — the list opens either way.
  if (result.toolKey) {
    try {
      await installApp(result.toolKey);
    } catch {
      console.error("joinInviteAction: tool install in the current space failed");
    }
  }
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
