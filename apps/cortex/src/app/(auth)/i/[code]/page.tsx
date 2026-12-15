/**
 * /i/<code> — where an invite link lands (ARCHITECTURE.md #64, #65). PUBLIC: the
 * visitor may have no session. It deliberately does NOT call requireSession().
 *
 * It lives in the `(auth)` group (the bare layout with the wordmark, like /join),
 * not `(public)`: it reads WHO is signed in (identity only, getCurrentUser), and
 * the `(public)` layout promises its pages read no identity.
 *
 * The data comes through ONE door: `get_public_invite(code)` (20261215000004), on
 * the ordinary server client (anon when signed out), never the admin client. It
 * gives the list's name, the inviter's display name and "valid or not" — never an
 * id, never an email, nothing from inside the list. Unknown, expired, used and
 * revoked codes all look the same, here too: one line.
 *
 * A business's join link (#68) uses the same address: when the code is not a
 * valid list invite, the page asks `get_public_org_invite` (business name,
 * inviter's display name, valid or not — same rules) and offers "Continue",
 * which only SENDS A REQUEST (actions.ts requestOrgJoinAction).
 *
 * THIS GET NEVER JOINS. Chat apps (WhatsApp) open a link to build its preview; if
 * opening it joined, the bot would use the link up. Joining is the POST behind
 * "Continue" (actions.ts), a human tap.
 */
import type { Metadata } from "next";
import { getActingUser } from "@/lib/acting-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { invitePageState, isInviteCode, type PublicInviteRow } from "@/lib/invite-links";
import { businessInviteState, type BusinessInviteState, type PublicOrgInviteRow } from "@/lib/org-join";
import { InviteView } from "./InviteView";

export const metadata: Metadata = {
  // A one-time invitation — keep it out of any index.
  robots: { index: false, follow: false },
};

export default async function InvitePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const codeOk = isInviteCode(code);

  const supabase = await createSupabaseServerClient();
  // getActingUser (#67): a user who may not act (email confirmation overdue)
  // goes to /verify-email instead of being offered to join.
  const user = supabase ? await getActingUser(supabase) : null;

  let row: PublicInviteRow | null = null;
  let failed = !supabase;
  if (supabase && codeOk) {
    const res = await supabase.rpc("get_public_invite", { p_code: code });
    if (res.error) {
      // Never the code — only that the lookup failed.
      console.error("InvitePage (get_public_invite) failed", res.error.message);
      failed = true;
    } else {
      row = ((res.data ?? []) as PublicInviteRow[])[0] ?? null;
    }
  }

  const state = invitePageState({ codeOk, failed, row, signedIn: user !== null });

  // Not a valid list invite: is it a business's join link? (#68)
  let business: BusinessInviteState | { kind: "unavailable" } | null = null;
  if (supabase && state.kind === "invalid" && codeOk) {
    const res = await supabase.rpc("get_public_org_invite", { p_code: code });
    if (res.error) {
      // Never the code. A failed lookup is "try again later", like the list
      // path — never "no longer valid", which would send people to ask the
      // manager for a new link (review of #68).
      console.error("InvitePage (get_public_org_invite) failed", res.error.message);
      business = { kind: "unavailable" };
    } else {
      const orgRow = ((res.data ?? []) as PublicOrgInviteRow[])[0] ?? null;
      business = businessInviteState(orgRow, user !== null);
    }
  }

  return (
    <InviteView
      state={business ?? state}
      code={codeOk ? code : ""}
      signedInAs={user ? (user.email ?? "") : null}
    />
  );
}
