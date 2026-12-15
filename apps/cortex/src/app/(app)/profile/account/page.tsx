/**
 * Server wrapper for "My account" (reached from the profile's Account section).
 * THE access boundary for this route: requireSession() is called HERE, first.
 *
 * Read through the RLS-scoped server client — the caller's own identity, never
 * the admin client:
 *   - the auth email (which account this is), a pending email change
 *     (`new_email`, #69) and a pending deletion request
 *     (app_metadata, lib/account-deletion.ts — ARCHITECTURE.md #63);
 *   - for the deletion warning: the businesses where the caller is an ADMIN and
 *     other people are members too. A shopping list / training plan is its own
 *     small org (one list = one org) — those are counted apart as "shared", not
 *     shown as a business with employees.
 */
import { getActingUser } from "@/lib/acting-user";
import { requireSession } from "@/lib/session";
import { syncProfileEmail } from "@/lib/profile-email-sync";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { deletionDueAt, deletionRequestedAt } from "@/lib/account-deletion";
import { AccountView, type DeletionContext } from "./AccountView";

type MembershipRow = {
  organization_id: string;
  organizations: { name: string } | null;
  membership_roles: Array<{ roles: { is_admin: boolean } | null }> | null;
};

async function deletionContext(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  userId: string,
): Promise<Pick<DeletionContext, "businesses" | "sharedCount">> {
  const empty = { businesses: [], sharedCount: 0 };
  const mine = await supabase
    .from("memberships")
    .select("organization_id, organizations(name), membership_roles(roles(is_admin))")
    .eq("user_id", userId);
  if (mine.error) return empty;
  const rows = (mine.data ?? []) as unknown as MembershipRow[];
  const orgIds = rows.map((r) => r.organization_id);
  if (orgIds.length === 0) return empty;

  // Other active members per org (RLS shows co-members' rows in my orgs).
  const [all, lists, plans] = await Promise.all([
    supabase.from("memberships").select("organization_id, user_id").in("organization_id", orgIds),
    supabase.from("shopping_lists").select("org_id").in("org_id", orgIds),
    supabase.from("workout_plans").select("org_id").in("org_id", orgIds),
  ]);
  if (all.error) return empty;
  const others = new Map<string, number>();
  for (const m of (all.data ?? []) as Array<{ organization_id: string; user_id: string }>) {
    if (m.user_id !== userId) others.set(m.organization_id, (others.get(m.organization_id) ?? 0) + 1);
  }
  const listOrgs = new Set(
    [...((lists.data ?? []) as Array<{ org_id: string }>), ...((plans.data ?? []) as Array<{ org_id: string }>)].map(
      (r) => r.org_id,
    ),
  );

  const businesses: DeletionContext["businesses"] = [];
  let sharedCount = 0;
  for (const r of rows) {
    const n = others.get(r.organization_id) ?? 0;
    if (n === 0) continue;
    if (listOrgs.has(r.organization_id)) {
      sharedCount += 1;
      continue;
    }
    const isAdmin = (r.membership_roles ?? []).some((mr) => mr.roles?.is_admin);
    if (isAdmin) businesses.push({ name: r.organizations?.name ?? "", others: n });
  }
  return { businesses, sharedCount };
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string | string[] }>;
}) {
  const session = await requireSession();
  // Back from an email-change confirmation link (/confirm, #69).
  const emailConfirmed = (await searchParams).email === "confirmed";
  // Safety net for the same copy /confirm does: a confirmation that reached us
  // some other way still ends with public.users.email = the confirmed address.
  // Only on the way back from a link; a no-op when nothing changed.
  if (emailConfirmed) await syncProfileEmail(session.userId);

  const supabase = await createSupabaseServerClient();
  const user = supabase ? await getActingUser(supabase) : null;
  const requestedAt = deletionRequestedAt(user);
  const ctx = supabase ? await deletionContext(supabase, session.userId) : { businesses: [], sharedCount: 0 };

  return (
    <AccountView
      email={user?.email ?? ""}
      emailChange={{
        // A change waiting for its confirmation link(s): GoTrue's `new_email`.
        pendingEmail: user?.new_email ?? null,
        confirmed: emailConfirmed,
      }}
      deletion={{
        requestedAt,
        dueAt: requestedAt ? deletionDueAt(requestedAt) : null,
        ...ctx,
      }}
    />
  );
}
