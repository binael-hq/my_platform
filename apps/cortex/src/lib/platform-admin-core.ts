/**
 * Platform admin ("ניהול מערכת") — the data and the one write behind the
 * /tools/admin tool (the old /profile/admin forwards there). ARCHITECTURE.md #46, #62.
 *
 * FRAMEWORK-FREE ON PURPOSE (same shape as tools/staff/login-link-core.ts): no
 * `next/*`, no "server-only"; both clients and the base URL are injected, so the
 * server wiring (lib/platform-admin.ts, the page and its action) stays thin.
 *
 * WHO: only a PLATFORM OWNER — a row in `public.platform_admins`, asked through
 * the caller's OWN RLS client via `isPlatformOwner` (the SECURITY DEFINER RPC
 * `auth_user_is_platform_owner`). Every function here re-checks it FIRST, before
 * the service client reads a single row — never trusting that a page above
 * already did. This is approach (b) of migration 20260609000001: cross-org power
 * lives only in server code holding the secret key, behind an app-level owner
 * check; no RLS policy is widened.
 *
 * WHAT IS READ (service client, after the check): every auth account (email,
 * created / last sign-in), its display name, its ACTIVE memberships (soft-deleted
 * memberships and organizations are left out) with the role names, and every
 * active organization with its members. app_metadata never leaves this module —
 * only the derived `canSendLink` boolean does.
 *
 * THE ONE WRITE — "send a login link": exactly the staff tool's mechanism and
 * security rule (tools/staff/login-link-core.ts), with gate 1 ("the actor holds
 * members.manage in that org") replaced by "the actor is a platform owner". The
 * target org is the account's OWN pending-password flag org, and gates 2–5 run
 * unchanged: sole membership in that org, the flag still set (no password chosen
 * yet), no admin role there. The flag is re-read after the mint. CANDIDATE
 * accounts (bound to a record, `cortex_candidate_record`) are left out: their
 * links belong to the recruiter's flow (candidates/invite-core.ts).
 *
 * AUDIT: every attempt is written to ai_log as `platform_admin.issue_login_link`
 * (target id + outcome, NEVER the link), in the ACTOR's active org (ai_log.org_id
 * is NOT NULL). For an eligible target the row is written BEFORE the mint: a
 * failed audit stops the attempt before a new token would invalidate a link the
 * employee may already hold (GoTrue keeps one recovery token per user).
 *
 * The list's `canSendLink` is a DISPLAY HINT computed from rows already loaded
 * (same gates, no per-user round-trips); the action re-checks with the real gate.
 *
 * THE SECOND WRITE — block / unblock (ARCHITECTURE.md #61): a GoTrue ban through
 * the service client, no migration. See setUserBlockedCore.
 *
 * ALSO READ: counts for the overview (PlatformStats), and the activity log — the
 * last ACTIVITY_LIMIT `platform_admin.*` rows of ai_log. A pending account
 * deletion request (#63) is passed as its date only (never the rest of
 * app_metadata).
 */
import type { SupabaseClient } from "@platform/db";
import { deletionRequestedAt } from "@/lib/account-deletion";
import { getCurrentUser, isPlatformOwner } from "@platform/auth";
import {
  candidateRecordOf,
  mustSetPassword,
  pendingPasswordOrg,
} from "@/lib/pending-password";
import {
  LOGIN_LINK_TTL_MINUTES,
  checkLoginLinkTarget,
  mintLoginLink,
} from "@/tools/staff/login-link-core";

export interface PlatformAdminDeps {
  /** The caller's JWT client: identity + the platform-owner check. */
  rlsDb: SupabaseClient;
  /** Service role: the cross-org reads and the link mint. */
  serviceDb: SupabaseClient;
}

/** One membership of a user, as the screen shows it. */
export interface AdminMembership {
  orgId: string;
  orgName: string;
  /** The org's parent's name for a child org (e.g. a candidate's org), else null. */
  parentName: string | null;
  /** Role names as stored ("Admin", "Member", …) — the view translates the two built-ins. */
  roles: string[];
  isAdmin: boolean;
}

export interface AdminUser {
  id: string;
  email: string;
  displayName: string | null;
  /** ISO timestamps. */
  createdAt: string;
  lastSignInAt: string | null;
  memberships: AdminMembership[];
  /** The staff rule holds right now: a login link may be sent. */
  canSendLink: boolean;
  /** Blocked right now (a GoTrue ban in force): cannot sign in, sessions refused. */
  blocked: boolean;
  /** A platform owner (a `platform_admins` row) — never blockable. */
  isPlatformAdmin: boolean;
  /** Display hint: neither a platform owner nor the viewer. The action re-checks. */
  canBlock: boolean;
  /** A pending deletion request (ISO), or null — lib/account-deletion.ts, #63. */
  deletionRequestedAt: string | null;
}

export interface AdminOrgMember {
  userId: string;
  email: string;
  displayName: string | null;
  roles: string[];
  isAdmin: boolean;
}

export interface AdminOrg {
  id: string;
  name: string;
  parentName: string | null;
  createdAt: string;
  members: AdminOrgMember[];
}

/** Counts for the "סקירה" view. "Week" / "month" = the last 7 / 30 days. */
export interface PlatformStats {
  users: number;
  orgs: number;
  usersWeek: number;
  usersMonth: number;
  orgsWeek: number;
  orgsMonth: number;
  /** Accounts that signed in during the last 7 days. */
  activeWeek: number;
  blocked: number;
  /** Accounts with a pending deletion request (#63). */
  pendingDeletion: number;
}

/** One platform-admin action from ai_log (`platform_admin.*`). */
export interface AdminActivity {
  id: string;
  at: string;
  /** "issue_login_link" | "block_user" | "unblock_user" | … (the intent's tail). */
  action: string;
  actorEmail: string;
  targetEmail: string | null;
  /** True when the row records a refusal / failure (`result.error`). */
  failed: boolean;
}

export interface PlatformOverview {
  users: AdminUser[];
  orgs: AdminOrg[];
  stats: PlatformStats;
  /** Newest first, at most ACTIVITY_LIMIT rows. */
  activity: AdminActivity[];
}

/** How many activity rows the screen shows. */
export const ACTIVITY_LIMIT = 100;
/** A ban "forever" — GoTrue takes a duration; 100 years. Lifted with "none". */
const BAN_FOREVER = "876000h";

/** A ban in force: `banned_until` set and still in the future. */
function isBanned(u: { banned_until?: string | null }, now: number): boolean {
  return Boolean(u.banned_until) && Date.parse(u.banned_until!) > now;
}

export interface PlatformLoginLink {
  link: string;
  email: string;
  /** The org the account was created in (its pending-password org). */
  orgName: string;
  expiresInMinutes: number;
}

/** The signed-in platform owner, or null. Fails closed. An owner who still has
 * to choose a password (the must-set flags) is not let in either. */
export async function platformOwnerActor(
  rlsDb: SupabaseClient,
): Promise<{ id: string } | null> {
  const actor = await getCurrentUser(rlsDb);
  if (!actor || mustSetPassword(actor)) return null;
  try {
    return (await isPlatformOwner(rlsDb)) ? { id: actor.id } : null;
  } catch {
    return null;
  }
}

/** PostgREST caps a response (config.toml `max_rows = 1000`): read every page. */
async function readAll<T>(
  label: string,
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const size = 1000;
  const all: T[] = [];
  for (let from = 0; ; from += size) {
    const res = await page(from, from + size - 1);
    if (res.error) throw new Error(`platform admin (${label}): ${res.error.message}`);
    const rows = (res.data ?? []) as T[];
    all.push(...rows);
    if (rows.length < size) return all;
  }
}

/** Every auth account, all pages (GoTrue caps a page at 1000). */
async function listAllAuthUsers(serviceDb: SupabaseClient) {
  const perPage = 1000;
  const all: Array<{
    id: string;
    email?: string;
    created_at: string;
    last_sign_in_at?: string | null;
    banned_until?: string | null;
    app_metadata?: Record<string, unknown>;
  }> = [];
  for (let page = 1; ; page++) {
    const res = await serviceDb.auth.admin.listUsers({ page, perPage });
    if (res.error) throw new Error(`platform admin (listUsers): ${res.error.message}`);
    const users = res.data?.users ?? [];
    all.push(...users);
    if (users.length < perPage) return all;
  }
}

type MembershipRow = {
  id: string;
  user_id: string;
  organization_id: string;
  deleted_at: string | null;
  membership_roles: Array<{ roles: { name: string; is_admin: boolean } | null }> | null;
};
type OrgRow = { id: string; name: string; parent_id: string | null; created_at: string; kind: string };

/**
 * The whole platform, for the admin screen. Returns null when the caller is not a
 * platform owner (the page turns that into a 404). Throws on a read error — a
 * failed read must not look like an empty platform.
 */
export async function loadPlatformOverview(
  deps: PlatformAdminDeps,
): Promise<PlatformOverview | null> {
  const { rlsDb, serviceDb } = deps;
  const actor = await platformOwnerActor(rlsDb);
  if (!actor) return null;

  const [authUsers, profiles, orgRows, allMemberships, ownerRows, logRows] = await Promise.all([
    listAllAuthUsers(serviceDb),
    readAll<{ id: string; display_name: string | null }>("users", (a, b) =>
      serviceDb.from("users").select("id, display_name").order("id").range(a, b),
    ),
    readAll<OrgRow>("organizations", (a, b) =>
      serviceDb
        .from("organizations")
        .select("id, name, parent_id, created_at, kind")
        .is("deleted_at", null)
        .order("created_at", { ascending: true })
        .order("id")
        .range(a, b),
    ),
    // ALL memberships, removed ones too: the link hint's gate 3 counts them.
    readAll<MembershipRow>("memberships", (a, b) =>
      serviceDb
        .from("memberships")
        .select("id, user_id, organization_id, deleted_at, membership_roles(roles(name, is_admin))")
        .order("id")
        .range(a, b),
    ),
    readAll<{ user_id: string }>("platform_admins", (a, b) =>
      serviceDb.from("platform_admins").select("user_id").order("user_id").range(a, b),
    ),
    // The activity log: this screen's own audit rows, newest first.
    readAll<LogRow>("ai_log", () =>
      serviceDb
        .from("ai_log")
        .select("id, user_id, intent, input, result, created_at")
        .like("intent", "platform_admin.%")
        .order("created_at", { ascending: false })
        .limit(ACTIVITY_LIMIT),
    ),
  ]);

  const owners = new Set(ownerRows.map((r) => r.user_id));
  const now = Date.now();
  const names =new Map(profiles.map((u) => [u.id, u.display_name]));
  const orgById = new Map(orgRows.map((o) => [o.id, o]));
  const parentNameOf = (o: OrgRow): string | null =>
    o.parent_id ? (orgById.get(o.parent_id)?.name ?? null) : null;

  // Shown: active memberships in ACTIVE orgs only (a soft-deleted org is not in orgById).
  const memberships = allMemberships.filter(
    (m) => m.deleted_at === null && orgById.has(m.organization_id),
  );
  const rolesOf = (m: MembershipRow) => {
    const roles = (m.membership_roles ?? [])
      .map((mr) => mr.roles)
      .filter((r): r is { name: string; is_admin: boolean } => r !== null);
    return { roles: roles.map((r) => r.name), isAdmin: roles.some((r) => r.is_admin) };
  };

  const emailOf = new Map(authUsers.map((u) => [u.id, u.email ?? ""]));

  // The link HINT — gates 2–5 of the staff rule on the rows in hand (the action
  // re-checks for real): the flag names an org, the account's ONLY membership row
  // (removed ones count) is an active one in that org, no admin role there, an
  // email exists, and it is not a candidate account.
  const rowsByUser = new Map<string, MembershipRow[]>();
  for (const m of allMemberships) {
    rowsByUser.set(m.user_id, [...(rowsByUser.get(m.user_id) ?? []), m]);
  }
  const linkable = new Set<string>();
  for (const u of authUsers) {
    const orgId = pendingPasswordOrg(u);
    if (!orgId || !u.email || candidateRecordOf(u)) continue;
    const rows = rowsByUser.get(u.id) ?? [];
    const only = rows.length === 1 ? rows[0]! : null;
    if (only && only.organization_id === orgId && only.deleted_at === null && !rolesOf(only).isAdmin) {
      linkable.add(u.id);
    }
  }

  const users: AdminUser[] = authUsers
    .map((u) => ({
      id: u.id,
      email: u.email ?? "",
      displayName: names.get(u.id) ?? null,
      createdAt: u.created_at,
      lastSignInAt: u.last_sign_in_at ?? null,
      memberships: memberships
        .filter((m) => m.user_id === u.id)
        .map((m) => {
          const org = orgById.get(m.organization_id)!;
          return { orgId: org.id, orgName: org.name, parentName: parentNameOf(org), ...rolesOf(m) };
        }),
      canSendLink: linkable.has(u.id),
      blocked: isBanned(u, now),
      isPlatformAdmin: owners.has(u.id),
      canBlock: !owners.has(u.id) && u.id !== actor.id,
      deletionRequestedAt: deletionRequestedAt(u),
    }))
    // Newest account first — the one an admin is most likely looking for.
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // A user's personal space (#66) is not a business: kept out of the businesses
  // list and its counts (it still shows under the user's own memberships).
  const orgs: AdminOrg[] = orgRows.filter((o) => o.kind !== "personal").map((o) => ({
    id: o.id,
    name: o.name,
    parentName: parentNameOf(o),
    createdAt: o.created_at,
    members: memberships
      .filter((m) => m.organization_id === o.id)
      .map((m) => ({
        userId: m.user_id,
        email: emailOf.get(m.user_id) ?? "",
        displayName: names.get(m.user_id) ?? null,
        ...rolesOf(m),
      }))
      // Admins first, then by name/email.
      .sort(
        (a, b) =>
          Number(b.isAdmin) - Number(a.isAdmin) ||
          (a.displayName || a.email).localeCompare(b.displayName || b.email),
      ),
  }));

  const DAY = 24 * 60 * 60 * 1000;
  const since = (iso: string | null | undefined, days: number) =>
    Boolean(iso) && now - Date.parse(iso!) <= days * DAY;
  const stats: PlatformStats = {
    users: users.length,
    orgs: orgs.length,
    usersWeek: users.filter((u) => since(u.createdAt, 7)).length,
    usersMonth: users.filter((u) => since(u.createdAt, 30)).length,
    orgsWeek: orgs.filter((o) => since(o.createdAt, 7)).length,
    orgsMonth: orgs.filter((o) => since(o.createdAt, 30)).length,
    activeWeek: users.filter((u) => since(u.lastSignInAt, 7)).length,
    blocked: users.filter((u) => u.blocked).length,
    pendingDeletion: users.filter((u) => u.deletionRequestedAt).length,
  };

  const activity: AdminActivity[] = logRows.map((r) => {
    const target = typeof r.input?.userId === "string" ? r.input.userId : null;
    return {
      id: r.id,
      at: r.created_at,
      action: r.intent.replace(/^platform_admin\./, ""),
      actorEmail: (r.user_id && emailOf.get(r.user_id)) || "",
      targetEmail: target ? (emailOf.get(target) ?? null) : null,
      failed: Boolean(r.result && "error" in r.result),
    };
  });

  return { users, orgs, stats, activity };
}

type LogRow = {
  id: string;
  user_id: string | null;
  intent: string;
  input: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  created_at: string;
};

export type BlockError = "notFound" | "cannotBlockSelf" | "cannotBlockAdmin" | "failed";

/**
 * Block (or unblock) an account — a GoTrue ban, no schema change: a banned user
 * cannot sign in, and GoTrue refuses its EXISTING access and refresh tokens at
 * once (getUser → "User is banned"), so requireSession sends it to /login on the
 * next request. Unblock lifts the ban (`ban_duration: "none"`).
 *
 * Refused: a non-owner caller ("notFound"), the caller themself
 * ("cannotBlockSelf"), any platform owner ("cannotBlockAdmin") — checked from
 * `platform_admins` on the server, never from the browser. Blocking does not touch
 * memberships or data; it only stops the account from signing in.
 *
 * AUDIT: `platform_admin.block_user` / `.unblock_user` in ai_log, written BEFORE
 * the change (no audit row → no change); a failed change writes a second row with
 * the error, and a refusal writes one row with it.
 */
export async function setUserBlockedCore(
  deps: PlatformAdminDeps,
  input: { userId: string; blocked: boolean; auditOrgId: string },
): Promise<{ ok: true } | { error: BlockError }> {
  const { rlsDb, serviceDb } = deps;
  const actor = await platformOwnerActor(rlsDb);
  if (!actor) return { error: "notFound" };

  const intent = input.blocked ? "platform_admin.block_user" : "platform_admin.unblock_user";
  const audit = async (result: Record<string, unknown>): Promise<boolean> => {
    const res = await serviceDb.from("ai_log").insert({
      user_id: actor.id,
      org_id: input.auditOrgId,
      intent,
      input: { userId: input.userId },
      result,
    });
    if (res.error) console.error("platform admin (ai_log)", res.error.message);
    return !res.error;
  };
  const refuse = async (error: BlockError): Promise<{ error: BlockError }> => {
    await audit({ error });
    return { error };
  };

  if (!input.userId) return refuse("failed");
  if (input.userId === actor.id) return refuse("cannotBlockSelf");
  const ownerRes = await serviceDb
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", input.userId)
    .maybeSingle();
  if (ownerRes.error) return refuse("failed");
  if (ownerRes.data) return refuse("cannotBlockAdmin");
  const target = await serviceDb.auth.admin.getUserById(input.userId);
  if (target.error || !target.data?.user) return refuse("failed");

  if (!(await audit({ requested: true }))) return { error: "failed" };
  const res = await serviceDb.auth.admin.updateUserById(input.userId, {
    ban_duration: input.blocked ? BAN_FOREVER : "none",
  });
  if (res.error) {
    console.error("platform admin (ban)", res.error.message);
    await audit({ error: "failed" });
    return { error: "failed" };
  }
  return { ok: true };
}

/**
 * Mint a first-login link for an account that has not chosen a password yet —
 * the staff rule, with the platform-owner check as gate 1. Errors are stable keys:
 * "notFound" (not a platform owner — the screen behaves as if it did not exist),
 * "loginLinkNotEligible", "failed". `auditOrgId` is the actor's active org (from
 * their session), where the ai_log row goes.
 */
export async function issuePlatformLoginLinkCore(
  deps: PlatformAdminDeps,
  input: { userId: string; baseUrl: string; auditOrgId: string },
): Promise<PlatformLoginLink | { error: string }> {
  const { rlsDb, serviceDb } = deps;
  const actor = await platformOwnerActor(rlsDb);
  if (!actor) return { error: "notFound" };

  const audit = async (result: Record<string, unknown>): Promise<boolean> => {
    const res = await serviceDb.from("ai_log").insert({
      user_id: actor.id,
      org_id: input.auditOrgId,
      intent: "platform_admin.issue_login_link",
      input: { userId: input.userId },
      result,
    });
    if (res.error) console.error("platform admin (ai_log)", res.error.message);
    return !res.error;
  };
  const refuse = async (error: string): Promise<{ error: string }> => {
    await audit({ error });
    return { error };
  };

  if (!input.userId) return refuse("loginLinkNotEligible");
  const uRes = await serviceDb.auth.admin.getUserById(input.userId);
  if (uRes.error || !uRes.data?.user) return refuse("loginLinkNotEligible");
  const orgId = pendingPasswordOrg(uRes.data.user);
  // Candidate accounts: the recruiter's flow, not this screen.
  if (!orgId || candidateRecordOf(uRes.data.user)) return refuse("loginLinkNotEligible");

  // Gates 2–5 of the staff rule, unchanged. "denied" there means "not an active
  // member of that org" — for us simply not eligible.
  const target = await checkLoginLinkTarget(serviceDb, orgId, input.userId);
  if (!target.ok) return refuse(target.error === "failed" ? "failed" : "loginLinkNotEligible");

  // Audit BEFORE the mint: no audit row → no new token (which would also kill a
  // link the employee may already hold).
  if (!(await audit({ issuing: true, orgId }))) return { error: "failed" };

  const orgRes = await serviceDb.from("organizations").select("name").eq("id", orgId).maybeSingle();
  const orgName = (orgRes.data as { name: string } | null)?.name ?? "";

  const minted = await mintLoginLink(serviceDb, {
    userId: input.userId,
    orgId,
    email: target.email,
    baseUrl: input.baseUrl,
  });
  if ("error" in minted) return minted;
  return { link: minted.link, email: target.email, orgName, expiresInMinutes: LOGIN_LINK_TTL_MINUTES };
}
