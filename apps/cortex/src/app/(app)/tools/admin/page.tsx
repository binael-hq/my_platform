/**
 * Server wrapper for the "ניהול מערכת" tool (ARCHITECTURE.md #46, #54). THE
 * access boundary for this route: requireSession() first, then the
 * platform-owner check — both HERE, on the server, before any data is read.
 *
 * Anyone who is not a platform owner gets the app's ordinary 404, exactly as if
 * the route did not exist (no "forbidden" page that would confirm it does). The
 * chip in the tools row and the profile row are decoration only.
 *
 * Data: lib/platform-admin-core.ts reads it with the SERVICE client, and only
 * after re-checking the owner status itself. The props carry no app_metadata —
 * only the derived `canSendLink`.
 */
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createCortexAdminClient } from "@/lib/supabase/admin";
import { loadPlatformOverview } from "@/lib/platform-admin-core";
import { AdminTool } from "@/tools/admin/views/AdminTool";

export default async function PlatformAdminToolPage() {
  await requireSession();

  const rlsDb = await createSupabaseServerClient();
  if (!rlsDb) notFound();

  const overview = await loadPlatformOverview({ rlsDb, serviceDb: createCortexAdminClient() });
  if (!overview) notFound();

  return (
    <AdminTool
      users={overview.users}
      orgs={overview.orgs}
      stats={overview.stats}
      activity={overview.activity}
    />
  );
}
