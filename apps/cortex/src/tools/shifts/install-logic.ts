/**
 * Shifts — SERVER WIRING: put the shifts tool on a new employee's home screen
 * (ARCHITECTURE.md #51).
 *
 * When a manager adds members to the shifts tool (`shifts.add_employees`), each
 * member who was really added also gets the tool installed in the SAME org
 * (`app_instances`, the per-user "my tools" list), so they see "משמרות" without
 * hunting for "+". Installed tools are per user, and `app_instances` has no
 * client write policy, so this needs the service client — the same as the
 * candidates/shopping provisioning.
 *
 * SAFETY: called only with user ids whose `shift_employees` insert just
 * succeeded on the ACTOR's RLS client — the DB already decided the actor may
 * manage the tool and the user is a member of this org (composite FK). The org is
 * always ctx.orgId (the session), never input. The unique constraint
 * (owner_id, org_id, definition_id) + ignoreDuplicates means an employee who
 * already has the tool gets no second row. Best-effort: a failure never undoes
 * the add (the employee can still add the tool from "+").
 *
 * SERVER-ONLY: holds the service client; the client runtime injects a throwing
 * stub instead (the intent runs server-side only).
 */
import "server-only";

import type { SupabaseClient } from "@platform/db";
import type { Ctx } from "@platform/cortex-core";

/** The shifts tool's seeded `app_definitions.key` (manifest id). */
const SHIFTS_APP_KEY = "shifts";

/**
 * "install" (the default — adding to the tool, and "return" after "left") or
 * "uninstall" ("left", stage 3: the tool leaves the employee's home screen in
 * this org, symmetric to #51). The SAME safety rule for both: the caller passes
 * only user ids whose shift_employees write just succeeded on the ACTOR's RLS
 * client, and the org is always ctx.orgId. Uninstall deletes only the shifts
 * instance of that user in that org — nothing else.
 */
export type InstallAction = "install" | "uninstall";
export type InstallShiftsFor = (userIds: string[], ctx: Ctx, action?: InstallAction) => Promise<void>;

export function createInstallShiftsFor(service: SupabaseClient): InstallShiftsFor {
  return async (userIds, ctx, action = "install") => {
    if (userIds.length === 0) return;
    try {
      const defRes = await service.from("app_definitions").select("id").eq("key", SHIFTS_APP_KEY).maybeSingle();
      const definitionId = (defRes.data as { id: string } | null)?.id;
      if (defRes.error || !definitionId) {
        console.error(`shifts: auto-${action} skipped (definition missing)`);
        return;
      }
      if (action === "uninstall") {
        const del = await service
          .from("app_instances")
          .delete()
          .eq("definition_id", definitionId)
          .eq("org_id", ctx.orgId)
          .in("owner_id", userIds);
        if (del.error) console.error("shifts: auto-uninstall failed", del.error.message);
        return;
      }
      const rows = userIds.map((userId) => ({ definition_id: definitionId, owner_id: userId, org_id: ctx.orgId }));
      const ins = await service
        .from("app_instances")
        .upsert(rows, { onConflict: "owner_id,org_id,definition_id", ignoreDuplicates: true });
      if (ins.error) console.error("shifts: auto-install failed", ins.error.message);
    } catch (error) {
      console.error(`shifts: auto-${action} failed`, error);
    }
  };
}
