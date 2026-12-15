// SERVER-ONLY. THE access boundary for every protected Cortex page.
import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ensurePersonalOrganization, getCurrentUser } from "@platform/auth";
import { mustSetPassword } from "@/lib/pending-password";
import { assertMayAct } from "@/lib/acting-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createCortexAdminClient } from "@/lib/supabase/admin";
import { ORG_COOKIE } from "@/lib/cookies";
import { pickActiveOrg } from "@/lib/spaces";

/**
 * The two halves of identity, and nothing else.
 *
 * Deliberately NOT the org name, the roles, or the client. A page that wants
 * more asks for more, explicitly; this is the minimum that makes a `Ctx`.
 */
export interface Session {
  userId: string;
  orgId: string;
  /** Whether the user holds an `is_admin` role in the ACTIVE org. The deliberate
   * "asks for more" this header describes — the shell reads it to gate admin-only
   * UI/intents. Derived, never a scoping key; RLS still enforces every access. */
  isAdmin: boolean;
}

/**
 * ============================================================================
 * THE GUARD. Every protected page calls this ITSELF, as its first statement.
 * ============================================================================
 * Not a layout, not the proxy. A layout does not reliably re-run on client-side
 * navigation, so a layout guard fires once and is then trusted for the rest of
 * the session — the same failure as trusting the proxy, wearing a different hat.
 * `src/proxy.ts` refreshes tokens and protects NOTHING.
 *
 * Identity travels from here to client components as PROPS, one level, from the
 * server wrapper that called this. It is deliberately never put in a React
 * context: a context is somewhere identity can be read from without a guard
 * having run above it, which is precisely the hole this shape exists to close.
 *
 * WHICH PAGES CALL IT — the whole surface, one line each:
 *   app/page.tsx                    -> requireSession() (Home; passes ids to HomeView)
 *   app/catalog/page.tsx            -> requireSession()
 *   app/comms/page.tsx              -> requireSession()
 *   app/notifications/page.tsx      -> requireSession()
 *   app/profile/page.tsx            -> requireSession()
 *   app/profile/edit/page.tsx       -> requireSession()
 *   app/profile/card/page.tsx       -> requireSession()
 *   app/profile/s/[key]/page.tsx    -> requireSession()
 *   app/profile/admin/page.tsx      -> requireSession(), then the platform-owner
 *                                      check; owner → redirect to /tools/admin,
 *                                      anyone else 404 (ARCHITECTURE.md #46, #62)
 *   app/tools/admin/page.tsx        -> requireSession(), then the platform-owner
 *                                      check (404 otherwise; ARCHITECTURE.md #62)
 *   app/settings/page.tsx           -> requireSession()
 *   app/settings/appearance/page.tsx-> requireSession()
 *   app/settings/language/page.tsx  -> requireSession()
 *   app/settings/version/page.tsx   -> requireSession()
 *   app/tools/inventory/page.tsx    -> requireSession() (passes ids to FullScreen)
 *   app/tools/[appId]/page.tsx      -> requireSession()
 *   app/verify-email/page.tsx       -> IDENTITY-ONLY, like /set-password: where
 *                                      requireSession() sends an account past its
 *                                      7 days without confirming (#59); it never
 *                                      calls requireSession() (that would loop).
 *   app/login/page.tsx              -> IDENTITY-ONLY redirect-if-authenticated. It
 *                                      never calls requireSession() (that would
 *                                      loop: requireSession sends the unauthed to
 *                                      /login, and this IS /login). It checks
 *                                      getCurrentUser alone and bounces an
 *                                      already-authenticated user to "/"; no
 *                                      memberships query, so zero-org users are
 *                                      forwarded too and requireSession on "/"
 *                                      routes them to /no-organization.
 *   app/(public)/c/[slug]/page.tsx  -> PUBLIC, no guard by design: a business
 *                                      card's page, read only through the
 *                                      get_public_business_card() function.
 *   app/(auth)/i/[code]/page.tsx    -> PUBLIC, no guard by design: an invite
 *                                      link's page, read only through the
 *                                      get_public_invite() function; it checks
 *                                      identity alone (getCurrentUser), like
 *                                      /login. Its join action does the same:
 *                                      a newcomer has no org yet, so
 *                                      requireSession() would send them to
 *                                      /no-organization (ARCHITECTURE.md #65).
 *   app/layout.tsx                 -> not a page; renders chrome only and reads
 *                                      no identity. See its note.
 */
export async function requireSession(): Promise<Session> {
  // (a) Identity, through the RLS-scoped server client.
  const supabase = await createSupabaseServerClient();
  const user = supabase ? await getCurrentUser(supabase) : null;
  if (!supabase || !user) {
    redirect("/login");
  }

  // (a.2) A staff account that has not chosen a password yet (created by a
  //       manager, entered through a first-login link) is sent to the mandatory
  //       set-password screen on EVERY app entry, until it does. The flag comes
  //       from getUser() — a fresh server read — so clearing it takes effect on
  //       the next request. See lib/pending-password.ts.
  if (mustSetPassword(user)) {
    redirect("/set-password?required=1");
  }

  // (a.3) "Confirm your email within 7 days" (#59, only with
  //       NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED=true): past the 7 days, a self-signup
  //       that has not opened its link is held on /verify-email until it does.
  //       Same fresh getUser() read as (a.2), so confirming takes effect at once.
  //       The rule lives in lib/acting-user.ts (#67) — the one place every action,
  //       page and route asks "may this user act" — so it is the same everywhere.
  assertMayAct(user);

  // (b) Active organizations, through the SAME RLS-scoped client. Never the
  //     admin client: this question is "which orgs may THIS caller act in", and
  //     the database already answers it correctly for the caller. Reaching for
  //     service_role here would bypass the very policy that makes the answer
  //     true, to re-implement it by hand, worse.
  //
  //     WHAT RLS ALREADY GUARANTEES — the memberships SELECT policy is:
  //         deleted_at is null
  //         AND private.org_is_active(organization_id)
  //         AND (user_id = auth.uid() OR private.auth_user_is_member_of(organization_id))
  //     So soft-deleted memberships and soft-deleted organizations are ALREADY
  //     excluded, exactly as private.auth_user_is_member_of would. We rely on
  //     that rather than re-filtering it here.
  //
  //     WHAT IT DOES NOT GUARANTEE, AND WHY `.eq("user_id")` IS LOAD-BEARING —
  //     look at the trailing OR: the policy also exposes CO-MEMBERS' membership
  //     rows in orgs you belong to. That is correct for a member list, and wrong
  //     here. Without the filter, "first by created_at" could return a colleague's
  //     membership and hand this session the wrong org. RLS does not restrict to
  //     the caller's own rows; this line does.
  //     The org's kind rides along (the organizations SELECT policy is "member
  //     of", so the caller reads their own orgs' kind): `personal` marks the
  //     user's own space (#66).
  //     `fresh`: a RE-read after the safety net below. Next memoizes identical
  //     GET fetches within one render, so the same query again would return the
  //     first (empty) answer; a request with its own AbortSignal is never
  //     memoized (nothing ever aborts it), so the read is real.
  const readMemberships = async (fresh = false) => {
    let q = supabase
      .from("memberships")
      .select("id, organization_id, created_at, organizations(kind)")
      .eq("user_id", user.id);
    if (fresh) q = q.abortSignal(new AbortController().signal);
    const res = await q.order("created_at", { ascending: true });
    if (res.error) {
      throw new Error(`requireSession (memberships): ${res.error.message}`);
    }
    return (res.data ?? []) as unknown as Array<{
      id: string;
      organization_id: string;
      created_at: string;
      organizations: { kind: string } | null;
    }>;
  };
  let memberships = await readMemberships();

  // (b.2) THE SAFETY NET (#66): every account always has a personal space. One
  //       that has none (an older account, an employee whose space was not made
  //       at creation) gets it here, on its next entry — the same
  //       ensurePersonalOrganization every path uses, so never a second one.
  //       Best-effort: a failure (e.g. before migration 20261215000009) never
  //       blocks the app, and is not retried for that user, by this server,
  //       for a few minutes.
  //       A CONCURRENT first entry (the page and a prefetch at once): one request
  //       creates the space; the other finds the org already there while its
  //       membership is still being written — so read again, briefly, until the
  //       space shows up, instead of sending the user to /no-organization.
  if (!memberships.some((m) => m.organizations?.kind === "personal")) {
    const spaceId = await ensurePersonalSpace(user.id);
    for (let i = 0; spaceId && i < 6; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 300));
      memberships = await readMemberships(true);
      if (memberships.some((m) => m.organization_id === spaceId)) break;
    }
  }

  // (c) Zero memberships -> an explicit, translated state. NOT an empty dashboard.
  //     Only if the safety net above could not make the personal space.
  if (memberships.length === 0) {
    redirect("/no-organization");
  }

  // (d)/(e) One membership -> that is the active org.
  //         More than one -> the user's chosen org (ORG_COOKIE) if it names one of
  //         these memberships, else the earliest by created_at, deterministically.
  //
  //         org-picker: DONE. A user can genuinely belong to many organizations
  //         (the schema is built for it: memberships is a join table, and roles are
  //         per-org precisely so the same person can be an admin in one org and a
  //         member in another). The cookie READER is here — the active org comes
  //         from the user's choice (ORG_COOKIE, the way locale and theme already
  //         do), with the earliest-by-created_at as the no-cookie first-visit
  //         default (stable across requests, which the picker needs; NOT a claim
  //         that the first org is the right one). The WRITER now exists too:
  //         OrganizationsScreen.switchTo sets ORG_COOKIE client-side and then does
  //         a FULL page load (window.location.assign) — deliberately not a soft
  //         navigation, so the root-mounted, non-org-scoped react-query cache is
  //         discarded and every tool re-reads the chosen org. The value it writes
  //         is still only ever trusted after the SECURITY match below.
  //
  //         SECURITY: the cookie is only ever matched AGAINST the memberships array
  //         already fetched through the RLS-scoped, `.eq("user_id")`-filtered client
  //         — never trusted as a scoping key on its own. A value that isn't one of
  //         the caller's own active memberships falls through to memberships[0].
  //         RLS already excluded soft-deleted memberships and inactive orgs, so a
  //         match is inherently a valid, active org owned by this user.
  //
  //         NO VALID COOKIE (#66): the earliest org that is NOT the personal
  //         space — a new employee or an invited user lands in the business they
  //         were invited to, not their own space. Only the personal space -> it.
  //         #70 SUPERSEDES the two paragraphs above where they differ: a list is
  //         never the active org; a cookie naming a list (or an org the user left)
  //         falls back to the personal space. The rule: lib/spaces.ts pickActiveOrg.
  const activeOrgCookie = (await cookies()).get(ORG_COOKIE)?.value;
  const active = pickActiveOrg(memberships, activeOrgCookie) ?? memberships[0]!;

  // (f) Admin status in the ACTIVE org. This is the "a page that wants more asks
  //     for more, explicitly" the Session header promises — a deliberate second
  //     question, not scope creep: every page now wants to know whether the caller
  //     is an admin here, so the shell can gate admin-only UI/intents.
  //
  //     Same RLS-scoped client, NEVER the admin client — the DB already answers
  //     "may THIS caller see these role rows" correctly, and service_role would
  //     only bypass the policy to re-implement it worse. Scoped to `active.id` (the
  //     membership row for the active org), so the roles considered are exactly the
  //     ones held IN that org. `!inner` + the embedded `roles.is_admin` filter make
  //     this "does any is_admin role hang off this membership".
  //
  //     FAILS CLOSED: a query error throws (like the memberships query above); it
  //     never defaults to true. Zero matching rows -> not an admin (false).
  const adminRes = await supabase
    .from("membership_roles")
    .select("membership_id, roles!inner(is_admin)")
    .eq("membership_id", active.id)
    .eq("roles.is_admin", true)
    .limit(1);

  if (adminRes.error) {
    throw new Error(`requireSession (admin role): ${adminRes.error.message}`);
  }
  const isAdmin = (adminRes.data ?? []).length > 0;

  return { userId: user.id, orgId: active.organization_id, isAdmin };
}

/**
 * After a failure, this server skips the safety net for THAT USER for a while
 * (ms). Per user, not global: one failure (a network blip, one broken account)
 * must not switch the safety net off for everyone else.
 */
const ENSURE_BACKOFF_MS = 5 * 60 * 1000;
const ensureSkipUntil = new Map<string, number>();
function backOff(userId: string): void {
  if (ensureSkipUntil.size > 5000) ensureSkipUntil.clear();
  ensureSkipUntil.set(userId, Date.now() + ENSURE_BACKOFF_MS);
}

/**
 * (b.2)'s call: make the user's personal space if it is missing. Returns its
 * id (just made, or made a moment ago by a concurrent request), or null on
 * failure. Never throws.
 */
async function ensurePersonalSpace(userId: string): Promise<string | null> {
  if (Date.now() < (ensureSkipUntil.get(userId) ?? 0)) return null;
  try {
    const admin = createCortexAdminClient();
    const res = await ensurePersonalOrganization(admin, userId);
    if (!res.error && res.organizationId) return res.organizationId;
    // A request that LOST the race to a concurrent one: its "look again"
    // inside ensurePersonalOrganization is the same GET as its first lookup,
    // and Next memoizes identical GETs within a render — so it sees the first
    // answer (none) and reports a failure. Ask the database itself (a request
    // with its own AbortSignal is never memoized; nothing aborts it) before
    // treating it as one.
    const again = await admin
      .from("organizations")
      .select("id")
      .eq("personal_owner_id", userId)
      .abortSignal(new AbortController().signal)
      .maybeSingle();
    if (!again.error && again.data) return (again.data as { id: string }).id;
    backOff(userId);
    return null;
  } catch {
    backOff(userId);
    return null;
  }
}
