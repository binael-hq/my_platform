/**
 * Install a tool for one user in one org — the write behind `installApp`.
 *
 * SERVER-ONLY and deliberately NOT in installed-apps.actions.ts: every export of
 * a "use server" file is a server action the browser can call with ANY
 * arguments, and this one takes the user and the org as parameters. Callers
 * pass identity they derived on the server: `installApp` from requireSession(),
 * the invite join (app/(auth)/i/[code]/actions.ts) from getCurrentUser() and
 * the user's own memberships read under RLS.
 *
 * Uses the service client (app_instances has no client write policy); the
 * userId + orgId given here are what confine the row. Idempotent.
 */
import "server-only";

import { createCortexAdminClient } from "@/lib/supabase/admin";

export async function installAppFor(userId: string, orgId: string, appKey: string): Promise<void> {
  const admin = createCortexAdminClient();

  const defRes = await admin
    .from("app_definitions")
    .select("id")
    .eq("key", appKey)
    .maybeSingle();
  if (defRes.error) throw new Error(`installApp (definition): ${defRes.error.message}`);
  if (!defRes.data) throw new Error(`installApp: unknown app "${appKey}"`);
  const definitionId = (defRes.data as { id: string }).id;

  // ON CONFLICT DO NOTHING against app_instances_owner_org_definition_unique.
  const ins = await admin.from("app_instances").upsert(
    { definition_id: definitionId, owner_id: userId, org_id: orgId },
    { onConflict: "owner_id,org_id,definition_id", ignoreDuplicates: true },
  );
  if (ins.error) throw new Error(`installApp (insert): ${ins.error.message}`);
}

/**
 * Remove a tool for one user in one org — the delete behind `uninstallApp`
 * and the tool-spaces panel (#75). Deletes ONLY that user's install row
 * (`app_instances`); the tool's data stays, exactly as before. Same rules as
 * installAppFor: server-only, identity derived by the caller. No-op if absent.
 */
export async function uninstallAppFor(userId: string, orgId: string, appKey: string): Promise<void> {
  const admin = createCortexAdminClient();

  const defRes = await admin
    .from("app_definitions")
    .select("id")
    .eq("key", appKey)
    .maybeSingle();
  if (defRes.error) throw new Error(`uninstallApp (definition): ${defRes.error.message}`);
  if (!defRes.data) return; // unknown app: nothing to remove
  const definitionId = (defRes.data as { id: string }).id;

  // Service bypasses RLS: the owner_id + org_id filters confine the delete to the
  // caller's own row. Never delete by a client-supplied owner.
  const del = await admin
    .from("app_instances")
    .delete()
    .eq("owner_id", userId)
    .eq("org_id", orgId)
    .eq("definition_id", definitionId);
  if (del.error) throw new Error(`uninstallApp (delete): ${del.error.message}`);
}
