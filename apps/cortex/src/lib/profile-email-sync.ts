import "server-only";

/**
 * Keep `public.users.email` equal to the CONFIRMED sign-in address.
 *
 * A confirmed email change (#57) updates only `auth.users.email`. Nothing copies
 * it to `public.users.email` — the column an org's admin reads through
 * `get_org_member_contacts` (#60) — so the staff screen would go on showing the
 * old address. This copies it over.
 *
 * ONLY A CONFIRMED ADDRESS: it reads `auth.users.email` from GoTrue (service
 * role), which GoTrue changes only after the link(s) were opened. A change still
 * waiting for confirmation lives in `new_email` and is never copied.
 *
 * The write needs the service client: `authenticated` has no UPDATE on `email`
 * (only display_name / avatar_path) and no SELECT on it (#60). Idempotent — no
 * write when the two already match. Never throws: a failure is logged and the
 * next call (the next confirm, or a visit to "My account") tries again.
 */
import { createCortexAdminClient } from "@/lib/supabase/admin";

export type ProfileEmailSync = "updated" | "unchanged" | "failed";

export async function syncProfileEmail(userId: string): Promise<ProfileEmailSync> {
  try {
    const admin = createCortexAdminClient();
    const fresh = await admin.auth.admin.getUserById(userId);
    const confirmed = fresh.data?.user?.email?.toLowerCase();
    if (fresh.error || !confirmed) return "failed";

    const row = await admin.from("users").select("email").eq("id", userId).maybeSingle();
    if (row.error || !row.data) return "failed";
    if ((row.data as { email: string }).email === confirmed) return "unchanged";

    const upd = await admin.from("users").update({ email: confirmed }).eq("id", userId);
    if (upd.error) {
      console.error("syncProfileEmail failed", upd.error.message);
      return "failed";
    }
    return "updated";
  } catch (e) {
    console.error("syncProfileEmail failed", e instanceof Error ? e.message : String(e));
    return "failed";
  }
}
