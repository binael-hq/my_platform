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
import { createCortexAdminClient } from "@/lib/supabase/admin";
import { ORG_COOKIE } from "@/lib/cookies";
import { isReservedSpaceName, normalizeSpaceName, type SpaceNameError } from "@/lib/spaces";
import { readMySpaces, type MySpace } from "@/lib/spaces-core";

export type { MySpace };

export interface MySpaces {
  /** The personal space first, then the rest earliest-joined first. */
  spaces: MySpace[];
  activeOrgId: string;
  /** The caller's own id — scopes their on-device arrangement (#76). */
  userId: string;
}

/** The caller's spaces for the fan, and which one is active. */
export async function listMySpaces(): Promise<MySpaces> {
  const { userId, orgId } = await requireSession();
  return { spaces: await readMySpaces(userId), activeOrgId: orgId, userId };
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
