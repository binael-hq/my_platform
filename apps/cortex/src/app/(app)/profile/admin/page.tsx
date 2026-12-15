/**
 * The OLD address of "ניהול מערכת" (ARCHITECTURE.md #46). The screen is now the
 * /tools/admin tool (#54); this route only forwards to it — and only for a
 * platform owner. Everyone else gets the app's ordinary 404, exactly as before,
 * so the old address still confirms nothing.
 *
 * Order matters: requireSession() first, then the owner check through the
 * caller's OWN client (the SECURITY DEFINER RPC), and only then the redirect.
 * `redirect()` throws by design, so it stays outside the try.
 */
import { notFound, redirect } from "next/navigation";
import { isPlatformOwner } from "@platform/auth";
import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function OldPlatformAdminPage() {
  await requireSession();

  const rlsDb = await createSupabaseServerClient();
  if (!rlsDb) notFound();

  let owner = false;
  try {
    owner = await isPlatformOwner(rlsDb);
  } catch (err) {
    console.error("OldPlatformAdminPage (isPlatformOwner) failed", err);
  }
  if (!owner) notFound();

  redirect("/tools/admin");
}
