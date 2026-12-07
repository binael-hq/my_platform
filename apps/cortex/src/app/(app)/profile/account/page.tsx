/**
 * Server wrapper for "My account" (reached from the profile's Account section).
 * THE access boundary for this route: requireSession() is called HERE, first.
 *
 * Only the auth email is read (to show which account this is), through the
 * RLS-scoped server client — the caller's own identity, never the admin client.
 */
import { getCurrentUser } from "@platform/auth";
import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AccountView } from "./AccountView";

export default async function AccountPage() {
  await requireSession();

  const supabase = await createSupabaseServerClient();
  const user = supabase ? await getCurrentUser(supabase) : null;

  return <AccountView email={user?.email ?? ""} />;
}
