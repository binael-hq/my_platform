"use server";

/**
 * The store's one read (ARCHITECTURE.md #77): the caller's spaces, and which
 * tools are installed for them in the space the store is adding to.
 *
 * Adding and removing go through #75's `setToolInSpace` (server-checked: the
 * target must be one of the caller's spaces; an admin-only tool is added only
 * where the caller is an admin; removing deletes only the install row).
 *
 * Identity from requireSession() only. The target space is re-checked against
 * the caller's own spaces (read under RLS). With no (or an unknown) id the
 * store adds to the caller's PERSONAL space ("כללי") — a new tool starts
 * there; the long-press panel (#75) adds it to more spaces. Never someone
 * else's space.
 */
import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { readMySpaces } from "@/lib/spaces-core";

export interface StoreSpace {
  id: string;
  name: string;
  personal: boolean;
  /** The caller is an admin here (may add admin-only tools). */
  isAdmin: boolean;
  /** The caller's active space. */
  active: boolean;
}

export interface StoreState {
  spaces: StoreSpace[];
  /** The space the store adds to (the requested one, else "כללי"). */
  targetId: string | null;
  /** Tool ids installed for the caller in the target space. */
  installed: string[];
}

export async function getStoreState(targetId: string | null): Promise<StoreState> {
  const { userId, orgId } = await requireSession();
  const mine = await readMySpaces(userId);
  const spaces: StoreSpace[] = mine.map((s) => ({ ...s, active: s.id === orgId }));
  const target =
    spaces.find((s) => s.id === targetId) ??
    spaces.find((s) => s.personal) ??
    spaces.find((s) => s.active) ??
    spaces[0] ??
    null;
  if (!target) return { spaces, targetId: null, installed: [] };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { spaces, targetId: target.id, installed: [] };
  // Same two reads as listInstalledApps: the install rows, then their keys.
  const res = await supabase
    .from("app_instances")
    .select("definition_id")
    .eq("owner_id", userId)
    .eq("org_id", target.id);
  if (res.error) throw new Error(`getStoreState (instances): ${res.error.message}`);
  const defIds = ((res.data ?? []) as Array<{ definition_id: string }>).map((r) => r.definition_id);
  let installed: string[] = [];
  if (defIds.length > 0) {
    const defs = await supabase.from("app_definitions").select("id, key").in("id", defIds);
    if (defs.error) throw new Error(`getStoreState (definitions): ${defs.error.message}`);
    installed = ((defs.data ?? []) as Array<{ key: string }>).map((d) => d.key);
  }
  return { spaces, targetId: target.id, installed };
}
