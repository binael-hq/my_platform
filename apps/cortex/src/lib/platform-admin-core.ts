/**
 * Platform admin ("ניהול מערכת") — the data and the one write behind the
 * /profile/admin screen. ARCHITECTURE.md #46.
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
 * yet), no admin role there. The flag is re-read after the mint. Every attempt is
 * written to ai_log as `platform_admin.issue_login_link` with the target id and
 * the outcome — NEVER the link.
 */
import type { SupabaseClient } from "@platform/db";
import { getCurrentUser, isPlatformOwner } from "@platform/auth";
import { pendingPasswordOrg } from "@/lib/pending-password";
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

export interface PlatformOverview {
  users: AdminUser[];
  orgs: AdminOrg[];
}

export interface PlatformLoginLink {
  link: string;
  email: string;
  /** The org the account was created in (its pending-password org). */
  orgName: string;
  expiresInMinutes: number;
}

/** True only for a signed-in platform owner. Fails closed. */
export async function actorIsPlatformOwner(rlsDb: SupabaseClient): Promise<boolean> {
  const actor = await getCurrentUser(rlsDb);
  if (!actor) return false;
  try {
    return await isPlatformOwner(rlsDb);
  } catch {
    return false;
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
    app_metadata?: Record<string, unknown>;
  }> = [];
  for (let page = 1; page <= 50; page++) {
    const res = await serviceDb.auth.admin.listUsers({ page, perPage });
    if (res.error) throw new Error(`platform admin (listUsers): ${res.error.message}`);
    const users = res.data?.users ?? [];
    all.push(...users);
    if (users.length < perPage) break;
  }
  return all;
}

type MembershipRow = {
  id: string;
  user_id: string;
  organization_id: string;
  membership_roles: Array<{ roles: { name: string; is_admin: boolean } | null }> | null;
};
type OrgRow = { id: string; name: string; parent_id: string | null; created_at: string };

/**
 * The whole platform, for the admin screen. Returns null when the caller is not a
 * platform owner (the page turns that into a 404). Throws on a read error — a
 * failed read must not look like an empty platform.
 */
export async function loadPlatformOverview(
  deps: PlatformAdminDeps,
): Promise<PlatformOverview | null> {
  const { rlsDb, serviceDb } = deps;
  if (!(await actorIsPlatformOwner(rlsDb))) return null;

  const [authUsers, profilesRes, orgsRes, membershipsRes] = await Promise.all([
    listAllAuthUsers(serviceDb),
    serviceDb.from("users").select("id, display_name"),
    serviceDb
      .from("organizations")
      .select("id, name, parent_id, created_at")
      .is("deleted_at", null)
      .order("created_at", { ascending: true }),
    serviceDb
      .from("memberships")
      .select("id, user_id, organization_id, membership_roles(roles(name, is_admin))")
      .is("deleted_at", null),
  ]);
  if (profilesRes.error) throw new Error(`platform admin (users): ${profilesRes.error.message}`);
  if (orgsRes.error) throw new Error(`platform admin (organizations): ${orgsRes.error.message}`);
  if (membershipsRes.error) {
    throw new Error(`platform admin (memberships): ${membershipsRes.error.message}`);
  }

  const names = new Map(
    ((profilesRes.data ?? []) as Array<{ id: string; display_name: string | null }>).map((u) => [
      u.id,
      u.display_name,
    ]),
  );
  const orgRows = (orgsRes.data ?? []) as OrgRow[];
  const orgById = new Map(orgRows.map((o) => [o.id, o]));
  const parentNameOf = (o: OrgRow): string | null =>
    o.parent_id ? (orgById.get(o.parent_id)?.name ?? null) : null;

  // Active memberships in ACTIVE orgs only (a soft-deleted org is not in orgById).
  const memberships = ((membershipsRes.data ?? []) as unknown as MembershipRow[]).filter((m) =>
    orgById.has(m.organization_id),
  );
  const rolesOf = (m: MembershipRow) => {
    const roles = (m.membership_roles ?? [])
      .map((mr) => mr.roles)
      .filter((r): r is { name: string; is_admin: boolean } => r !== null);
    return { roles: roles.map((r) => r.name), isAdmin: roles.some((r) => r.is_admin) };
  };

  const emailOf = new Map(authUsers.map((u) => [u.id, u.email ?? ""]));

  // canSendLink: only accounts that still carry the flag are worth checking.
  const linkable = new Set<string>();
  await Promise.all(
    authUsers.map(async (u) => {
      const orgId = pendingPasswordOrg(u);
      if (!orgId) return;
      const check = await checkLoginLinkTarget(serviceDb, orgId, u.id);
      if (check.ok) linkable.add(u.id);
    }),
  );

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
    }))
    // Newest account first — the one an admin is most likely looking for.
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const orgs: AdminOrg[] = orgRows.map((o) => ({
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
          (a.displayName ?? a.email).localeCompare(b.displayName ?? b.email),
      ),
  }));

  return { users, orgs };
}

/**
 * Mint a first-login link for an account that has not chosen a password yet —
 * the staff rule, with the platform-owner check as gate 1. Errors are stable keys:
 * "notFound" (not a platform owner — the screen behaves as if it did not exist),
 * "loginLinkNotEligible", "failed".
 */
export async function issuePlatformLoginLinkCore(
  deps: PlatformAdminDeps,
  input: { userId: string; baseUrl: string },
): Promise<PlatformLoginLink | { error: string }> {
  const { rlsDb, serviceDb } = deps;
  const actor = await getCurrentUser(rlsDb);
  if (!actor || !(await actorIsPlatformOwner(rlsDb))) return { error: "notFound" };

  const outcome = await (async (): Promise<PlatformLoginLink | { error: string }> => {
    if (!input.userId) return { error: "loginLinkNotEligible" };
    const uRes = await serviceDb.auth.admin.getUserById(input.userId);
    if (uRes.error || !uRes.data?.user) return { error: "loginLinkNotEligible" };
    const orgId = pendingPasswordOrg(uRes.data.user);
    if (!orgId) return { error: "loginLinkNotEligible" };

    // Gates 2–5 of the staff rule, unchanged. "denied" there means "not an active
    // member of that org" — for us simply not eligible.
    const target = await checkLoginLinkTarget(serviceDb, orgId, input.userId);
    if (!target.ok) {
      return { error: target.error === "failed" ? "failed" : "loginLinkNotEligible" };
    }

    const orgRes = await serviceDb.from("organizations").select("name").eq("id", orgId).maybeSingle();
    const orgName = (orgRes.data as { name: string } | null)?.name ?? "";

    const minted = await mintLoginLink(serviceDb, {
      userId: input.userId,
      orgId,
      email: target.email,
      baseUrl: input.baseUrl,
    });
    if ("error" in minted) return minted;
    return {
      link: minted.link,
      email: target.email,
      orgName,
      expiresInMinutes: LOGIN_LINK_TTL_MINUTES,
    };
  })();

  // Audit every attempt by a platform owner — the outcome only, never the link.
  const audit = await serviceDb.from("ai_log").insert({
    user_id: actor.id,
    intent: "platform_admin.issue_login_link",
    input: { userId: input.userId },
    result: "error" in outcome ? { error: outcome.error } : { ok: true },
  });
  if (audit.error) {
    // The link is a password reset; an unaudited one is not handed out.
    console.error("platform admin (ai_log)", audit.error.message);
    return { error: "failed" };
  }

  return outcome;
}
