"use server";

/**
 * Which of the caller's spaces a tool appears in, and turning it on or off in
 * one of them (ARCHITECTURE.md #75) — the panel a long-press on a tool word
 * opens.
 *
 * "Appears in a space" IS the existing install (#28): the caller's own
 * `app_instances` row for that org. On = installAppFor, off = uninstallAppFor;
 * removing deletes only that row, never the tool's data.
 *
 * WHO MAY: identity from requireSession() only. The target must be one of the
 * caller's own spaces (re-read under RLS, never trusted from the browser). A
 * tool marked `requiresAdmin` (staff, orders, candidates…) may be ADDED only
 * where the caller is an admin — the catalog's rule (#51), now enforced on the
 * server. REMOVING is always allowed: it deletes only the caller's own install
 * row (a demoted manager must still be able to clear it from their bar). Every
 * other tool: any member, for themselves, as today. An unknown or unavailable
 * tool is refused.
 */
import { getApp } from "@platform/cortex-core";
import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getServerRuntime } from "@/cortex/server-runtime";
import { installAppFor, uninstallAppFor } from "@/lib/installed-apps-core";
import { readMySpaces, type MySpace } from "@/lib/spaces-core";

export interface ToolSpace {
  id: string;
  name: string;
  personal: boolean;
  /** The tool is installed for the caller in this space. */
  installed: boolean;
  /** The caller may not ADD it here (admin-only tool, not an admin, not
   * installed). An installed tool can always be removed. */
  locked: boolean;
  /** This is the caller's active space. */
  active: boolean;
}

/** The tool's manifest, or null if it is unknown or can't be added anywhere. */
async function usableTool(appKey: unknown) {
  if (typeof appKey !== "string" || appKey.length === 0) return null;
  await getServerRuntime();
  const manifest = getApp(appKey)?.manifest;
  if (!manifest || manifest.status === "unavailable") return null;
  return manifest;
}

/** May not ADD an admin-only tool here. */
const mayNotAdd = (requiresAdmin: boolean | undefined, space: MySpace) =>
  Boolean(requiresAdmin) && !space.isAdmin;

/** Every space of the caller, with whether this tool is in it and whether
 * they may change that. Unknown tool → []. */
export async function listToolSpaces(appKey: string): Promise<ToolSpace[]> {
  const { userId, orgId } = await requireSession();
  const manifest = await usableTool(appKey);
  if (!manifest) return [];
  const spaces = await readMySpaces(userId);
  if (spaces.length === 0) return [];

  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];
  const def = await supabase.from("app_definitions").select("id").eq("key", manifest.id).maybeSingle();
  if (def.error) throw new Error(`listToolSpaces (definition): ${def.error.message}`);
  const installedIn = new Set<string>();
  if (def.data) {
    const inst = await supabase
      .from("app_instances")
      .select("org_id")
      .eq("owner_id", userId)
      .eq("definition_id", (def.data as { id: string }).id)
      .in(
        "org_id",
        spaces.map((s) => s.id),
      );
    if (inst.error) throw new Error(`listToolSpaces (instances): ${inst.error.message}`);
    for (const r of (inst.data ?? []) as Array<{ org_id: string }>) installedIn.add(r.org_id);
  }

  return spaces.map((s) => ({
    id: s.id,
    name: s.name,
    personal: s.personal,
    installed: installedIn.has(s.id),
    locked: !installedIn.has(s.id) && mayNotAdd(manifest.requiresAdmin, s),
    active: s.id === orgId,
  }));
}

export type SetToolInSpaceResult = { ok: true } | { ok: false; error: "notAllowed" | "failed" };

/** Turn a tool on (install) or off (remove, data kept) in one of the
 * caller's spaces. */
export async function setToolInSpace(
  appKey: string,
  orgId: string,
  on: boolean,
): Promise<SetToolInSpaceResult> {
  const { userId } = await requireSession();
  const manifest = await usableTool(appKey);
  if (!manifest) return { ok: false, error: "notAllowed" };
  const spaces = await readMySpaces(userId);
  const space = spaces.find((s) => s.id === orgId);
  if (!space || (on === true && mayNotAdd(manifest.requiresAdmin, space))) {
    return { ok: false, error: "notAllowed" };
  }
  try {
    if (on === true) await installAppFor(userId, space.id, manifest.id);
    else await uninstallAppFor(userId, space.id, manifest.id);
  } catch {
    return { ok: false, error: "failed" };
  }
  return { ok: true };
}
