"use server";

/**
 * The spaces fan's server side (ARCHITECTURE.md #74): list the caller's spaces,
 * switch the active space, rename a business.
 *
 * SECURITY: identity always comes from requireSession() (the session cookie and
 * the #67 gate inside it), never from the caller. Every read is the caller's
 * own RLS-scoped client, so it can only ever see the caller's own memberships;
 * an org id the browser sends is only ever matched AGAINST that list. Creating a
 * space is NOT here: the fan calls the existing createOrgAction (#30).
 */
import { cookies } from "next/headers";
import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createCortexAdminClient } from "@/lib/supabase/admin";
import { ORG_COOKIE } from "@/lib/cookies";
import { isReservedSpaceName, isSpaceKind, normalizeSpaceName, type SpaceNameError } from "@/lib/spaces";

export interface MySpace {
  id: string;
  name: string;
  /** The user's own space ("כללי", #66): shown under that name, never renamed. */
  personal: boolean;
  /** The caller holds an admin role here. */
  isAdmin: boolean;
}

export interface MySpaces {
  /** The personal space first, then the rest earliest-joined first. */
  spaces: MySpace[];
  activeOrgId: string;
}

/** The caller's spaces, read under RLS. Lists and orgs the caller can no
 * longer read (left, soft-deleted, inactive) are never in it. */
async function readMySpaces(userId: string): Promise<MySpace[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];
  // `organizations!inner`: a membership whose org the caller cannot read is
  // dropped here, instead of showing up under a made-up name.
  const res = await supabase
    .from("memberships")
    .select("id, organization_id, created_at, organizations!inner(name, kind)")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (res.error) throw new Error(`listMySpaces (memberships): ${res.error.message}`);
  const rows = (res.data ?? []) as unknown as Array<{
    id: string;
    organization_id: string;
    organizations: { name: string; kind: string } | null;
  }>;
  const spaceRows = rows.filter((r) => r.organizations && isSpaceKind(r.organizations.kind));
  if (spaceRows.length === 0) return [];

  const adminRes = await supabase
    .from("membership_roles")
    .select("membership_id, roles!inner(is_admin)")
    .in(
      "membership_id",
      spaceRows.map((r) => r.id),
    )
    .eq("roles.is_admin", true);
  if (adminRes.error) throw new Error(`listMySpaces (admin roles): ${adminRes.error.message}`);
  const adminMemberships = new Set(
    ((adminRes.data ?? []) as Array<{ membership_id: string }>).map((r) => r.membership_id),
  );

  const spaces = spaceRows.map((r) => ({
    id: r.organization_id,
    name: r.organizations!.name,
    personal: r.organizations!.kind === "personal",
    isAdmin: adminMemberships.has(r.id),
  }));
  return [...spaces.filter((s) => s.personal), ...spaces.filter((s) => !s.personal)];
}

/** The caller's spaces for the fan, and which one is active. */
export async function listMySpaces(): Promise<MySpaces> {
  const { userId, orgId } = await requireSession();
  return { spaces: await readMySpaces(userId), activeOrgId: orgId };
}

export type SwitchSpaceResult = { ok: true } | { ok: false };

/**
 * Make one of the caller's spaces the active one: the same cookie the
 * "Organizations" screen writes (#30), but only after the server checked the id
 * is a SPACE the caller is a member of. requireSession() still re-checks the
 * cookie on every request (#70); this only refuses to write a bad one. The
 * client then does a full page load, as the Organizations screen does.
 */
export async function switchSpace(orgId: string): Promise<SwitchSpaceResult> {
  const { userId } = await requireSession();
  if (typeof orgId !== "string" || orgId.length === 0) return { ok: false };
  const spaces = await readMySpaces(userId);
  if (!spaces.some((s) => s.id === orgId)) return { ok: false };
  (await cookies()).set(ORG_COOKIE, orgId, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });
  return { ok: true };
}

export type RenameSpaceResult = { ok: true; name: string } | { ok: false; error: SpaceNameError | "notAllowed" | "failed" };

/**
 * Rename a business. Only its admin, never the personal space ("כללי" is
 * always called that), never a list. `organizations` has no UPDATE policy for
 * `authenticated`, so the write goes through the service client — AFTER the
 * caller's own RLS read proved membership, kind and admin role; the `.eq("id")`
 * plus `.eq("kind", "general")` confine it to that one business.
 */
export async function renameSpace(orgId: string, rawName: string): Promise<RenameSpaceResult> {
  const { userId } = await requireSession();
  const parsed = normalizeSpaceName(rawName);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const spaces = await readMySpaces(userId);
  const target = spaces.find((s) => s.id === orgId);
  if (!target || target.personal || !target.isAdmin) return { ok: false, error: "notAllowed" };
  // Same per-user duplicate guard as creating (#30): two of MY spaces never
  // share a name, so the fan can tell them apart.
  const clash =
    isReservedSpaceName(parsed.name) ||
    spaces.some((s) => s.id !== orgId && s.name.trim().toLowerCase() === parsed.name.toLowerCase());
  if (clash) return { ok: false, error: "nameExists" };

  let admin;
  try {
    admin = createCortexAdminClient();
  } catch {
    return { ok: false, error: "failed" };
  }
  const upd = await admin
    .from("organizations")
    .update({ name: parsed.name })
    .eq("id", orgId)
    .eq("kind", "general");
  if (upd.error) return { ok: false, error: "failed" };
  return { ok: true, name: parsed.name };
}
