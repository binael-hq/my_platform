"use server";

/**
 * The invite page's two actions (ARCHITECTURE.md #65). Both run ONLY on a tap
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
import { redirect, unstable_rethrow } from "next/navigation";
import { signOut } from "@platform/auth";
import { getActingUser } from "@/lib/acting-user";
import type { MessageKey } from "@/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ORG_COOKIE } from "@/lib/cookies";
import { installAppFor } from "@/lib/installed-apps-core";
import { planJoinSpace } from "@/lib/join-space";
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
import { orgJoinRequestErrorKey, requestOrgJoinCore } from "@/lib/org-join";

export interface JoinInviteState {
  /** An `invite.*` key, or null. Never a raw database message. */
  error: MessageKey | null;
}

/** Same lifetime and attributes as the client-side org switch (lib/cookies.ts). */
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * "Continue": join through the link as the signed-in user and open the list in
 * place. A list never becomes the active org (#65, settleJoinerSpace). Not signed in → the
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

  // getActingUser (#67): past the 7 days without confirming the email, joining
  // is refused like every other action — the user is sent to /verify-email.
  const user = await getActingUser(supabase);
  if (!user) redirect(inviteAuthHref(code, "login"));

  // A staff account with no password yet: choose one first, then come back here
  // (requireSession would send it there anyway on the next screen, without next).
  if (mustSetPassword(user)) redirect(landingAfterSignIn(user, invitePath(code)));

  // "Already joined? Open the list" sends mode=memberOnly: then the server only
  // ever calls the READ-ONLY open_invite_as_member — no join, no used link —
  // and a non-member gets the one "no longer valid" line.
  const mode = joinModeFromForm(formData.get("mode"));
  const result = await joinInviteCore(supabase, code, mode);
  if (!result.ok) {
    if (result.notAuthenticated) redirect(inviteAuthHref(code, "login"));
    // The kind only — never the code.
    console.error("joinInviteAction failed:", result.code ?? "unexpected");
    return { error: joinErrorKey(result.code) };
  }

  // "Already joined? Open the list" WRITES NOTHING: no cookie, no install.
  // Only a real join ("Continue") settles the space (ARCHITECTURE.md #65).
  if (mode === "join") await settleJoinerSpace(supabase, user.id, result.toolKey);
  redirect(result.destination);
}

/**
 * After a join: a list is never the active org (ARCHITECTURE.md #65). The rule
 * is lib/join-space.ts `planJoinSpace`:
 *  - active org (cookie, else earliest membership) is `general` → it stays; the
 *    tool is added there.
 *  - active org is a `shopping_list` (a cookie left by the old join) and the
 *    user has a `general` org → back to it (the cookie is cleared, or pointed at
 *    the first `general` org when that is not the default); the tool is added
 *    there, never in the list.
 *  - no `general` org at all → nothing is changed or installed; the list opens.
 * The list itself opens in place either way (shopping reads every org, #40).
 *
 * Best effort: the join has already succeeded, so a failure here is logged (no
 * code, no ids) and the list still opens. Next's own control flow (a redirect /
 * notFound thrown from inside) is re-thrown first, never swallowed.
 */
async function settleJoinerSpace(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  userId: string,
  toolKey: string | null,
): Promise<void> {
  try {
    // The caller's OWN active memberships, through RLS, earliest first — the
    // same read and order requireSession() uses to pick the active org.
    const res = await supabase
      .from("memberships")
      .select("organization_id, created_at, organizations(kind)")
      .eq("user_id", userId)
      .order("created_at", { ascending: true });
    if (res.error) throw new Error(res.error.message);
    const rows = (res.data ?? []) as Array<{
      organization_id: string;
      organizations: { kind: string | null } | Array<{ kind: string | null }> | null;
    }>;
    const memberships = rows.map((r) => {
      const org = Array.isArray(r.organizations) ? r.organizations[0] : r.organizations;
      return { orgId: String(r.organization_id), kind: org?.kind ?? null };
    });

    const jar = await cookies();
    const plan = planJoinSpace({ memberships, cookie: jar.get(ORG_COOKIE)?.value });
    if (plan.cookie.action === "clear") jar.delete(ORG_COOKIE);
    if (plan.cookie.action === "set") {
      // Same attributes as the org switcher's cookie (lib/cookies.ts).
      jar.set(ORG_COOKIE, plan.cookie.orgId, { path: "/", maxAge: ONE_YEAR_SECONDS, sameSite: "lax" });
    }
    if (toolKey && plan.installOrgId) await installAppFor(userId, plan.installOrgId, toolKey);
  } catch (error) {
    unstable_rethrow(error);
    console.error("joinInviteAction: settling the joiner's space failed");
  }
}

export interface RequestOrgJoinState {
  /** An `invite.*` key, or null. Never a raw database message. */
  error: MessageKey | null;
  /** True once a request is waiting for the manager. */
  sent: boolean;
}

/**
 * "Continue" on a BUSINESS's join link (ARCHITECTURE.md #68): sends a request
 * the manager must approve — never a membership. Same door as the list join
 * above: only on a tap (POST), identity from getActingUser alone (a newcomer
 * may belong nowhere yet), the RLS client (their own JWT), the form sends only
 * the code. `request_org_join` decides everything.
 *
 * Answers: a request is waiting → "sent" (the screen says so; the joiner's
 * active space is NOT touched — once approved, the business simply appears in
 * their org switcher). Already an active member → straight into the business.
 * Rejected before through this same link → "the manager did not approve".
 * Refused → one translated line (a dead link gets the page's one line).
 */
export async function requestOrgJoinAction(
  _prev: RequestOrgJoinState,
  formData: FormData,
): Promise<RequestOrgJoinState> {
  const code = formData.get("code");
  if (!isInviteCode(code)) return { error: "invite.invalid", sent: false };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "invite.errorFailed", sent: false };

  const user = await getActingUser(supabase);
  if (!user) redirect(inviteAuthHref(code, "login"));
  if (mustSetPassword(user)) redirect(landingAfterSignIn(user, invitePath(code)));

  const result = await requestOrgJoinCore(supabase, code);
  if (!result.ok) {
    if (result.notAuthenticated) redirect(inviteAuthHref(code, "login"));
    // The kind only — never the code.
    console.error("requestOrgJoinAction failed:", result.code ?? "unexpected");
    return { error: orgJoinRequestErrorKey(result.code), sent: false };
  }

  if (result.status === "member") {
    // Already in: open the business, with the same cookie the org switcher
    // writes (requireSession re-checks it against the memberships).
    const jar = await cookies();
    jar.set(ORG_COOKIE, result.orgId, { path: "/", maxAge: ONE_YEAR_SECONDS, sameSite: "lax" });
    redirect("/");
  }

  // Rejected through this link before: say so, plainly — nothing was sent.
  if (result.status === "declined") return { error: "invite.requestDeclined", sent: false };

  return { error: null, sent: true };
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
