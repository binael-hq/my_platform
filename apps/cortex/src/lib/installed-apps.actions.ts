"use server";

import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getApp } from "@platform/cortex-core";
import { getServerRuntime } from "@/cortex/server-runtime";
import { installAppFor, uninstallAppFor } from "@/lib/installed-apps-core";

// SECURITY: identity ALWAYS comes from requireSession() (the session cookie),
// NEVER from the caller. Reads go through the RLS-scoped client; writes go through
// the service client (app_instances has no client write policy) but are always
// scoped to the session's userId + orgId — the service client bypasses RLS, so
// those .eq filters are what confine every write to the caller's own row.

/** The app keys the current user has installed IN THEIR ACTIVE ORG, install order. */
export async function listInstalledApps(): Promise<string[]> {
  const { userId, orgId } = await requireSession();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  // 1) the user's instances in this org, earliest-installed first.
  const inst = await supabase
    .from("app_instances")
    .select("definition_id, created_at")
    .eq("owner_id", userId)
    .eq("org_id", orgId)
    .order("created_at", { ascending: true });
  if (inst.error) throw new Error(`listInstalledApps (instances): ${inst.error.message}`);
  const rows = (inst.data ?? []) as Array<{ definition_id: string; created_at: string }>;
  if (rows.length === 0) return [];

  // 2) map definition_id -> key (app_definitions is readable by authenticated).
  const defIds = rows.map((r) => r.definition_id);
  const defs = await supabase.from("app_definitions").select("id, key").in("id", defIds);
  if (defs.error) throw new Error(`listInstalledApps (definitions): ${defs.error.message}`);
  const keyById = new Map(
    ((defs.data ?? []) as Array<{ id: string; key: string }>).map((d) => [d.id, d.key]),
  );
  // Preserve install order from step 1; drop any id with no matching definition.
  return rows.map((r) => keyById.get(r.definition_id)).filter((k): k is string => Boolean(k));
}

/** Install an app for the current user in their active org. Idempotent. */
export async function installApp(appKey: string): Promise<void> {
  const { userId, orgId, isAdmin } = await requireSession();
  // An admin-only tool is added only by an admin of the active org (#75) — the
  // catalog already hides the toggle; this makes the server agree.
  if (!isAdmin) {
    await getServerRuntime();
    if (getApp(appKey)?.manifest.requiresAdmin) return;
  }
  // The write itself lives in a server-only module (it takes user + org as
  // parameters, so it must never be a server action of its own).
  await installAppFor(userId, orgId, appKey);
}

/** Uninstall an app for the current user in their active org. No-op if absent. */
export async function uninstallApp(appKey: string): Promise<void> {
  const { userId, orgId } = await requireSession();
  await uninstallAppFor(userId, orgId, appKey);
}
