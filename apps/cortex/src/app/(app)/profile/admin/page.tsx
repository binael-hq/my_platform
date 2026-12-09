/**
 * Server wrapper for "ניהול מערכת" — the platform admin screen (ARCHITECTURE.md
 * #46). THE access boundary for this route: requireSession() first, then the
 * platform-owner check — both HERE, on the server, before any data is read.
 *
 * Anyone who is not a platform owner gets the app's ordinary 404, exactly as if
 * the route did not exist (no "forbidden" page that would confirm it does).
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
import { AdminView } from "./AdminView";

export default async function PlatformAdminPage() {
  await requireSession();

  const rlsDb = await createSupabaseServerClient();
  if (!rlsDb) notFound();

  const overview = await loadPlatformOverview({ rlsDb, serviceDb: createCortexAdminClient() });
  if (!overview) notFound();

  return <AdminView users={overview.users} orgs={overview.orgs} />;
}
