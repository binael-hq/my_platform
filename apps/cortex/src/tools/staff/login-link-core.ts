/**
 * Staff — the FIRST-LOGIN LINK a manager sends a new employee (e.g. over WhatsApp).
 *
 * FRAMEWORK-FREE ON PURPOSE (same shape as candidates/invite-core.ts): no `next/*`,
 * no `"server-only"`; both clients and the base URL are injected, so the server
 * wiring (login-link-logic.ts) is a thin adapter.
 *
 * WHAT IT DOES: mints a one-time Supabase RECOVERY token for the employee and wraps
 * it in OUR link — `/join?token_hash=…` — never GoTrue's raw action_link. /join is
 * a click-to-continue page (a link preview bot fetching the URL must not burn the
 * one-time token), which then verifies the token and lands on a MANDATORY
 * /set-password screen.
 *
 * ═══ THE SECURITY RULE — WHO MAY GET A LINK ═══════════════════════════════════
 * A login link IS a password reset: whoever holds it can sign in as that user. So
 * a manager may get one ONLY for an account that is "theirs to hand out":
 *   1. The ACTOR holds `members.manage` in their ACTIVE org (ctx.orgId — never the
 *      caller's claim). Checked on the actor's RLS client, like addMemberToOrg.
 *   2. The TARGET is a member of THAT org.
 *   3. The target has NEVER signed in (auth.users.last_sign_in_at is null). Once
 *      the employee has used a link (or logged in any other way), no new link can
 *      ever be minted — the account now belongs to them.
 *   4. The account was CREATED BY THE JOIN, not linked: it has exactly ONE
 *      membership (this org), and that membership was created within a few
 *      minutes of the auth user itself. A pre-existing identity that
 *      addMemberToOrg merely LINKED (someone who signed up elsewhere, a candidate,
 *      a member of another org) fails this, so a manager can never take over an
 *      account that existed before they added it.
 *   5. The target holds NO admin role in this org (members.manage is not admin,
 *      so this blocks a non-admin manager from stepping into a new admin).
 * Anything else → "loginLinkNotEligible" (the UI says the employee signs in with
 * their own details). A target outside the org, or an actor without the
 * permission → "denied".
 *
 * LINK LIFETIME: the token is GoTrue's email OTP — single use, valid for the
 * project's OTP expiry (Supabase default 3600s = 1 hour). Re-sending mints a fresh
 * one; that is the intended recovery for an expired link.
 */
import type { SupabaseClient } from "@platform/db";
import { getCurrentUser, hasPermission } from "@platform/auth";

export interface StaffLoginLinkDeps {
  /** Actor-scoped (their JWT): identity + the members.manage gate + the org name. */
  rlsDb: SupabaseClient;
  /** Service-role: memberships/auth-user reads across RLS and the token mint. */
  serviceDb: SupabaseClient;
}

/** Max gap between creating the auth user and creating its membership for the
 * account to count as "created by this join". The real gap is milliseconds; a
 * pre-existing identity that was linked later is days/months apart. */
const CREATED_BY_JOIN_WINDOW_MS = 10 * 60 * 1000;

/** How long a link works — mirrors the Supabase OTP expiry (default 1 hour).
 * Informational only (shown in the UI); GoTrue is what enforces it. */
export const LOGIN_LINK_TTL_MINUTES = 60;

export interface StaffLoginLink {
  link: string;
  /** The active org's name, for the WhatsApp message ("…joined you to <org>…"). */
  orgName: string;
  expiresInMinutes: number;
}

type Eligibility = { ok: true; email: string } | { ok: false; error: string };

/** Gate 1: the actor holds members.manage in the active org. */
async function actorMayManage(rlsDb: SupabaseClient, orgId: string): Promise<boolean> {
  const actor = await getCurrentUser(rlsDb);
  if (!actor) return false;
  try {
    return await hasPermission(rlsDb, actor.id, orgId, "members.manage");
  } catch {
    return false; // fail closed
  }
}

/** Gates 2–4 for ONE target user. Assumes gate 1 already passed. */
async function checkTarget(
  serviceDb: SupabaseClient,
  orgId: string,
  userId: string,
): Promise<Eligibility> {
  // Every membership of the target (service: the actor can't see other orgs').
  const mRes = await serviceDb
    .from("memberships")
    .select("id, organization_id, created_at")
    .eq("user_id", userId);
  if (mRes.error) return { ok: false, error: "failed" };
  const memberships = (mRes.data ?? []) as Array<{
    id: string;
    organization_id: string;
    created_at: string;
  }>;
  const here = memberships.find((m) => m.organization_id === orgId);
  // Gate 2: not in the actor's org → indistinguishable from "no such user".
  if (!here) return { ok: false, error: "denied" };
  // Gate 4a: belongs to any other org → a pre-existing / shared account.
  if (memberships.length !== 1) return { ok: false, error: "loginLinkNotEligible" };

  const uRes = await serviceDb.auth.admin.getUserById(userId);
  const user = uRes.data?.user;
  if (uRes.error || !user || !user.email) return { ok: false, error: "failed" };
  // Gate 3: has signed in at least once → the account is the employee's now.
  if (user.last_sign_in_at) return { ok: false, error: "loginLinkNotEligible" };
  // Gate 4b: the account must have been created by this join, not linked later.
  const userCreated = Date.parse(user.created_at);
  const joined = Date.parse(here.created_at);
  if (
    !Number.isFinite(userCreated) ||
    !Number.isFinite(joined) ||
    Math.abs(joined - userCreated) > CREATED_BY_JOIN_WINDOW_MS
  ) {
    return { ok: false, error: "loginLinkNotEligible" };
  }

  // Gate 5: never for an ADMIN of this org. members.manage does not imply admin,
  // so a link for a not-yet-signed-in admin would let a non-admin manager step
  // into an admin account (privilege escalation). Promote after they sign in.
  const mrRes = await serviceDb
    .from("membership_roles")
    .select("role_id")
    .eq("membership_id", here.id);
  if (mrRes.error) return { ok: false, error: "failed" };
  const roleIds = ((mrRes.data ?? []) as Array<{ role_id: string }>).map((r) => r.role_id);
  if (roleIds.length > 0) {
    const adminRes = await serviceDb
      .from("roles")
      .select("id")
      .in("id", roleIds)
      .eq("is_admin", true);
    if (adminRes.error) return { ok: false, error: "failed" };
    if ((adminRes.data ?? []).length > 0) return { ok: false, error: "loginLinkNotEligible" };
  }

  return { ok: true, email: user.email };
}

/** Mint a first-login link for one employee of the actor's active org. */
export async function issueStaffLoginLinkCore(
  deps: StaffLoginLinkDeps,
  input: { userId: string; orgId: string; baseUrl: string },
): Promise<StaffLoginLink | { error: string }> {
  const { rlsDb, serviceDb } = deps;
  const { userId, orgId, baseUrl } = input;
  if (!userId || !orgId) return { error: "denied" };

  if (!(await actorMayManage(rlsDb, orgId))) return { error: "denied" };

  const target = await checkTarget(serviceDb, orgId, userId);
  if (!target.ok) return { error: target.error };

  // The org name through the ACTOR's client — they are a member, so RLS allows it.
  const orgRes = await rlsDb.from("organizations").select("name").eq("id", orgId).maybeSingle();
  const orgName = (orgRes.data as { name: string } | null)?.name ?? "";

  // Admin generateLink does NOT send an email; we only take the hashed token.
  const gen = await serviceDb.auth.admin.generateLink({
    type: "recovery",
    email: target.email,
  });
  const hashed = gen.data?.properties?.hashed_token;
  if (gen.error || !hashed) return { error: "failed" };

  return {
    link: `${baseUrl}/join?token_hash=${encodeURIComponent(hashed)}`,
    orgName,
    expiresInMinutes: LOGIN_LINK_TTL_MINUTES,
  };
}

/** Which members of the actor's active org may still get a link (for the
 * "send again" button). Empty for an actor without members.manage. */
export async function listPendingLoginsCore(
  deps: StaffLoginLinkDeps,
  input: { orgId: string },
): Promise<string[]> {
  const { rlsDb, serviceDb } = deps;
  if (!input.orgId || !(await actorMayManage(rlsDb, input.orgId))) return [];

  const mRes = await serviceDb
    .from("memberships")
    .select("user_id")
    .eq("organization_id", input.orgId);
  if (mRes.error) return [];
  const userIds = ((mRes.data ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);

  const checks = await Promise.all(
    userIds.map(async (id) => ((await checkTarget(serviceDb, input.orgId, id)).ok ? id : null)),
  );
  return checks.filter((id): id is string => id !== null);
}
