"use server";

/**
 * "Am I a platform owner?" — for DECORATION only: the shell shows the
 * "ניהול מערכת" chip when this says yes (ARCHITECTURE.md #62). It is NOT a
 * guard: /tools/admin re-checks on the server and 404s everyone else, and every
 * admin action re-checks per call.
 *
 * Asked through the caller's OWN client (the SECURITY DEFINER RPC
 * `auth_user_is_platform_owner`), so it can only ever answer about the caller.
 * Any failure — no session, an RPC error — is "no".
 */
import { isPlatformOwner } from "@platform/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getActingUser } from "@/lib/acting-user";

export async function amIPlatformOwnerAction(): Promise<boolean> {
  const db = await createSupabaseServerClient();
  if (!db) return false;
  // The one "may this user act" gate (#67), outside the try so its redirect
  // is not swallowed.
  if (!(await getActingUser(db))) return false;
  try {
    return await isPlatformOwner(db);
  } catch {
    return false;
  }
}
