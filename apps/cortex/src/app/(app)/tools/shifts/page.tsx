/**
 * Full-screen route shell for the Shifts tool. Thin — it just renders the tool's
 * FullScreen view (the shell hosts; the tool implements).
 *
 * THE access boundary for this route: requireSession() is called HERE, as the
 * first statement. Since stage 2 the tool is open to every org member, and this
 * page decides WHAT the member sees:
 *
 *   isAdmin    → the manager screens (from the session).
 *   isEmployee → (asked for everyone; a manager in the tool also gets "My
 *                submission") the user has a shift_employees row in the active org — read
 *                through the SAME RLS-scoped server client the orders page uses
 *                for the org name (never the admin client; the table is readable
 *                by every org member). A query error fails CLOSED (false).
 *                A row marked "left" (stage 3) does not count.
 *   isPersonal → the active org is the user's personal space (kind
 *                'personal'): the tool works only inside a business, so
 *                FullScreen shows "create a business" for everyone.
 *   neither    → FullScreen shows "you're not in the shifts tool".
 *
 * Both flags only pick the UI. RLS is the boundary: every write on a shifts
 * table requires `shifts.manage` (admins only today).
 */
import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { FullScreen } from "@/tools/shifts/views/FullScreen";

export default async function ShiftsToolPage() {
  const { userId, orgId, isAdmin } = await requireSession();

  // Asked for managers too: a manager who is also in the tool gets their own
  // "My submission" section next to the manager screens.
  let isEmployee = false;
  let isPersonal = false;
  const supabase = await createSupabaseServerClient();
  if (supabase) {
    const [employeeRes, orgRes] = await Promise.all([
      supabase
        .from("shift_employees")
        .select("id")
        .eq("org_id", orgId)
        .eq("user_id", userId)
        .is("left_at", null)
        .limit(1),
      supabase.from("organizations").select("kind").eq("id", orgId).maybeSingle(),
    ]);
    if (!employeeRes.error) isEmployee = (employeeRes.data ?? []).length > 0;
    if (!orgRes.error) isPersonal = orgRes.data?.kind === "personal";
  }

  return (
    <FullScreen
      userId={userId}
      orgId={orgId}
      isAdmin={isAdmin}
      isEmployee={isEmployee}
      isPersonal={isPersonal}
    />
  );
}
