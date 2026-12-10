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
 * ═══ THE "PENDING PASSWORD" FLAG (lib/pending-password.ts) ═════════════════════
 * When staff `add_member` CREATES an account (addMemberToOrg's `created: true` —
 * not when it links an existing one),
 * {@link markPendingPasswordCore} stamps `app_metadata.cortex_pending_password_org
 * = <org id>`. Only the service role can write app_metadata. The flag is cleared
 * when the employee chooses a password (set-password action) — and from then on
 * no link can be minted, because the account is now theirs.
 *
 * ═══ THE SECURITY RULE — WHO MAY GET A LINK ═══════════════════════════════════
 * A login link IS a password reset: whoever holds it can sign in as that user. So
 * a manager may get one ONLY when ALL hold:
 *   1. The ACTOR holds `members.manage` in their ACTIVE org (ctx.orgId — never the
 *      caller's claim). Checked on the actor's RLS client, like addMemberToOrg.
 *   2. The TARGET is a member of THAT org.
 *   3. The target has NO other membership (not a shared / pre-existing account).
 *   4. The target carries the pending-password flag FOR THIS ORG — i.e. this org's
 *      staff tool created the account, and they have not chosen a password yet.
 *   5. The target holds NO admin role in this org (members.manage is not admin,
 *      so this blocks a non-admin manager from stepping into a new admin).
 * Anything else → "loginLinkNotEligible" (the UI says the employee signs in with
 * their own details). A target outside the org, or an actor without the
 * permission → "denied".
 *
 * ═══ RESET LINK — A PHONE-ONLY EMPLOYEE WHO FORGOT THEIR PASSWORD ═════════════
 * An account with an INTERNAL address (lib/staff-email.ts, #48) has no mailbox,
 * so "forgot password" cannot reach it. For such an account gate 4 is replaced
 * by "the address is internal": the manager may send a RESET link even after a
 * password was chosen — gates 1, 2, 3 (this business ONLY, removed memberships
 * included) and 5 (never an admin) still hold. Only the staff tool asks for it
 * (`allowReset`); the platform-admin screen keeps the first-login rule. The
 * ai_log row of `staff.issue_login_link` records it (`reset: true`), never the
 * link (`redactInLog`).
 *
 * RACE: the flag is re-read AFTER the token is minted; if the employee chose a
 * password in between, the fresh token is discarded (only we ever saw it).
 *
 * LINK LIFETIME: the token is GoTrue's email OTP — single use, valid for the
 * project's OTP expiry (Supabase default 3600s = 1 hour). Re-sending mints a fresh
 * one (and invalidates the previous one).
 */
import type { SupabaseClient } from "@platform/db";
import { getCurrentUser, hasPermission } from "@platform/auth";
import {
  MUST_SET_PASSWORD_KEY,
  PENDING_PASSWORD_KEY,
  pendingPasswordOrg,
} from "@/lib/pending-password";
import { normalizeIsraeliMobile } from "@/lib/israeli-phone";
import { internalStaffPhone, isInternalStaffEmail } from "@/lib/staff-email";

/**
 * app_metadata key: the employee's Israeli mobile ("9725XXXXXXXX") as the
 * manager typed it when ADDING them — so the WhatsApp button opens a chat with
 * that number (also on "send again"). Written only by the service role, only on
 * an account this org's add just CREATED (markPendingPasswordCore), never read
 * back for anything but the link panel.
 */
export const STAFF_PHONE_KEY = "cortex_staff_phone";

function staffPhoneOf(user: { app_metadata?: Record<string, unknown> | null }): string | null {
  const value = user.app_metadata?.[STAFF_PHONE_KEY];
  return typeof value === "string" ? normalizeIsraeliMobile(value) : null;
}

export interface StaffLoginLinkDeps {
  /** Actor-scoped (their JWT): identity + the members.manage gate + the org name. */
  rlsDb: SupabaseClient;
  /** Service-role: memberships/auth-user reads across RLS, the flag, the token mint. */
  serviceDb: SupabaseClient;
}

/** How long a link works — mirrors the Supabase OTP expiry (default 1 hour).
 * Informational only (shown in the UI); GoTrue is what enforces it. */
export const LOGIN_LINK_TTL_MINUTES = 60;

export interface StaffLoginLink {
  link: string;
  /** The active org's name, for the WhatsApp message ("…joined you to <org>…"). */
  orgName: string;
  expiresInMinutes: number;
  /** The employee's mobile ("9725XXXXXXXX") when the manager gave one, else null —
   * WhatsApp then opens a chat with that number instead of the contact picker. */
  phone: string | null;
  /** A password RESET for a phone-only employee (not their first login). */
  reset: boolean;
}

type Eligibility =
  /** kind "first": the first-login flag for this org; "reset": an internal-address
   * account with a password (only when the caller allowed resets). */
  | { ok: true; email: string; phone: string | null; kind: "first" | "reset" }
  | { ok: false; error: string };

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

/** The target's only membership, if it is exactly one and it is in `orgId`. */
async function soleMembershipIn(
  serviceDb: SupabaseClient,
  orgId: string,
  userId: string,
): Promise<{ id: string } | { error: string }> {
  // Every membership of the target (service: the actor can't see other orgs').
  const mRes = await serviceDb
    .from("memberships")
    .select("id, organization_id, deleted_at")
    .eq("user_id", userId);
  if (mRes.error) return { error: "failed" };
  const memberships = (mRes.data ?? []) as Array<{
    id: string;
    organization_id: string;
    deleted_at: string | null;
  }>;
  // Gate 2: an ACTIVE member of the actor's org (a removed — soft-deleted —
  // membership doesn't count) → otherwise indistinguishable from "no such user".
  const here = memberships.find((m) => m.organization_id === orgId && m.deleted_at === null);
  if (!here) return { error: "denied" };
  // Gate 3: ANY other membership row — removed ones included, to stay fail-closed
  // — means a pre-existing / shared account.
  if (memberships.length !== 1) return { error: "loginLinkNotEligible" };
  return { id: here.id };
}

/** Gates 2–5 for ONE target user. Assumes gate 1 already passed. Exported for
 * the platform-admin screen (lib/platform-admin-core.ts), which replaces gate 1
 * with "the actor is a platform owner" and keeps 2–5 byte-for-byte. */
export async function checkLoginLinkTarget(
  serviceDb: SupabaseClient,
  orgId: string,
  userId: string,
  options: { allowReset?: boolean } = {},
): Promise<Eligibility> {
  const membership = await soleMembershipIn(serviceDb, orgId, userId);
  if ("error" in membership) return { ok: false, error: membership.error };

  const uRes = await serviceDb.auth.admin.getUserById(userId);
  const user = uRes.data?.user;
  if (uRes.error || !user || !user.email) return { ok: false, error: "failed" };
  // Gate 4: created by THIS org's staff tool and no password chosen yet — or, for
  // a reset (staff tool only), an internal-address account (no mailbox).
  const flagged = pendingPasswordOrg(user) === orgId;
  const resettable = !flagged && options.allowReset === true && isInternalStaffEmail(user.email);
  if (!flagged && !resettable) return { ok: false, error: "loginLinkNotEligible" };

  // Gate 5: never for an ADMIN of this org.
  const mrRes = await serviceDb
    .from("membership_roles")
    .select("role_id")
    .eq("membership_id", membership.id);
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

  // A reset never reaches a PLATFORM OWNER, whatever their address.
  if (resettable) {
    const ownerRes = await serviceDb.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle();
    if (ownerRes.error) return { ok: false, error: "failed" };
    if (ownerRes.data) return { ok: false, error: "loginLinkNotEligible" };
  }

  return {
    ok: true,
    email: user.email,
    // The internal address IS the phone; a pre-#48 account may carry it in metadata.
    phone: staffPhoneOf(user) ?? internalStaffPhone(user.email),
    kind: flagged ? "first" : "reset",
  };
}

/**
 * Stamp the pending-password flag on an account staff `add_member` just CREATED in
 * `orgId` — called only when addMemberToOrg reports `created: true` (decided by
 * the path that actually ran, so no check-then-add race). Re-checks on the server
 * side what "just created" means as a second line of defence, so a mistaken call
 * can't flag someone else's account: the user's ONLY membership is `orgId` and
 * they have never signed in. Returns whether the flag was set.
 */
export async function markPendingPasswordCore(
  serviceDb: SupabaseClient,
  input: { userId: string; orgId: string; phone?: string | null },
): Promise<boolean> {
  const { userId, orgId } = input;
  const phone = input.phone ? normalizeIsraeliMobile(input.phone) : null;
  const membership = await soleMembershipIn(serviceDb, orgId, userId);
  if ("error" in membership) return false;

  const uRes = await serviceDb.auth.admin.getUserById(userId);
  const user = uRes.data?.user;
  if (uRes.error || !user || user.last_sign_in_at) return false;

  const upd = await serviceDb.auth.admin.updateUserById(userId, {
    // Only these keys — GoTrue merges app_metadata per top-level key. No password
    // in this call (see migration 20261208000001's note).
    app_metadata: {
      [PENDING_PASSWORD_KEY]: orgId,
      [MUST_SET_PASSWORD_KEY]: true,
      ...(phone ? { [STAFF_PHONE_KEY]: phone } : {}),
    },
  });
  return !upd.error;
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

  const target = await checkLoginLinkTarget(serviceDb, orgId, userId, { allowReset: true });
  if (!target.ok) return { error: target.error };

  // The org name through the ACTOR's client — they are a member, so RLS allows it.
  const orgRes = await rlsDb.from("organizations").select("name").eq("id", orgId).maybeSingle();
  const orgName = (orgRes.data as { name: string } | null)?.name ?? "";

  const minted = await mintLoginLink(serviceDb, {
    userId,
    orgId,
    email: target.email,
    baseUrl,
    kind: target.kind,
  });
  if ("error" in minted) return minted;
  return {
    link: minted.link,
    orgName,
    expiresInMinutes: LOGIN_LINK_TTL_MINUTES,
    phone: target.phone,
    reset: target.kind === "reset",
  };
}

/**
 * Mint the one-time link for a target that ALREADY passed
 * {@link checkLoginLinkTarget} for `orgId`, then re-read the flag (the
 * check→mint race). Shared by the staff tool and the platform-admin screen.
 */
export async function mintLoginLink(
  serviceDb: SupabaseClient,
  input: {
    userId: string;
    orgId: string;
    email: string;
    baseUrl: string;
    /** "reset" (internal address, staff tool): the re-check is "still an internal
     * address and still only in this org" instead of the first-login flag. */
    kind?: "first" | "reset";
  },
): Promise<{ link: string } | { error: string }> {
  const { userId, orgId, email, baseUrl } = input;
  const kind = input.kind ?? "first";
  // Admin generateLink does NOT send an email; we only take the hashed token.
  const gen = await serviceDb.auth.admin.generateLink({ type: "recovery", email });
  const hashed = gen.data?.properties?.hashed_token;
  if (gen.error || !hashed) return { error: "failed" };

  // Close the check→mint race: if the employee chose a password meanwhile (flag
  // cleared), discard the fresh token — it never leaves this function.
  const again = await serviceDb.auth.admin.getUserById(userId);
  if (again.error) return { error: "loginLinkNotEligible" };
  if (kind === "first" && pendingPasswordOrg(again.data?.user) !== orgId) {
    return { error: "loginLinkNotEligible" };
  }
  if (kind === "reset") {
    // Every gate again (sole membership, internal address, not an admin, not a
    // platform owner) — a promotion between the check and the mint must win.
    const still = await checkLoginLinkTarget(serviceDb, orgId, userId, { allowReset: true });
    if (!still.ok || still.kind !== "reset") return { error: "loginLinkNotEligible" };
    // A reset link must END in a new password: without this flag /set-password
    // could be skipped and the link would be a silent way into the account.
    // Cleared by the same password save that clears the first-login flags.
    const upd = await serviceDb.auth.admin.updateUserById(userId, {
      app_metadata: { [MUST_SET_PASSWORD_KEY]: true },
    });
    if (upd.error) return { error: "failed" };
  }

  return { link: `${baseUrl}/join?token_hash=${encodeURIComponent(hashed)}` };
}

/** Which members of the actor's active org may get a link: `pending` (no
 * password yet — "send again") and `reset` (internal address with a password —
 * "send a reset link"). Empty for an actor without members.manage. */
export async function listPendingLoginsCore(
  deps: StaffLoginLinkDeps,
  input: { orgId: string },
): Promise<{ pending: string[]; reset: string[] }> {
  const { rlsDb, serviceDb } = deps;
  const none = { pending: [], reset: [] };
  if (!input.orgId || !(await actorMayManage(rlsDb, input.orgId))) return none;

  const mRes = await serviceDb
    .from("memberships")
    .select("user_id")
    .eq("organization_id", input.orgId)
    .is("deleted_at", null);
  if (mRes.error) return none;
  const userIds = ((mRes.data ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);

  const checks = await Promise.all(
    userIds.map(async (id) => {
      const r = await checkLoginLinkTarget(serviceDb, input.orgId, id, { allowReset: true });
      return r.ok ? { id, kind: r.kind } : null;
    }),
  );
  const ok = checks.filter((c): c is { id: string; kind: "first" | "reset" } => c !== null);
  return {
    pending: ok.filter((c) => c.kind === "first").map((c) => c.id),
    reset: ok.filter((c) => c.kind === "reset").map((c) => c.id),
  };
}
