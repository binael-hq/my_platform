/**
 * The caller's spaces, read under RLS (#74). SERVER-ONLY and deliberately NOT
 * in a "use server" file: it takes the user id as a parameter, and every
 * export of a "use server" file is an action the browser can call with any
 * arguments. Callers pass the id they got from requireSession().
 */
import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSpaceKind } from "@/lib/spaces";

export interface MySpace {
  id: string;
  name: string;
  /** The user's own space ("כללי", #66): shown under that name, never renamed. */
  personal: boolean;
  /** The caller holds an admin role here. */
  isAdmin: boolean;
}

/**
 * The personal space first, then the rest earliest-joined first. Lists, and
 * orgs the caller can no longer read (left, soft-deleted, inactive), are never
 * in it. A read error throws (fails closed).
 */
export async function readMySpaces(userId: string): Promise<MySpace[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];
  // `organizations!inner`: a membership whose org the caller cannot read is
  // dropped here, instead of showing up under a made-up name.
  const res = await supabase
    .from("memberships")
    .select("id, organization_id, created_at, organizations!inner(name, kind)")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (res.error) throw new Error(`readMySpaces (memberships): ${res.error.message}`);
  const rows = (res.data ?? []) as unknown as Array<{
    id: string;
    organization_id: string;
    organizations: { name: string; kind: string } | null;
  }>;
  const spaceRows = rows.filter((r) => r.organizations && isSpaceKind(r.organizations.kind));
  if (spaceRows.length === 0) return [];

  const adminRes = await supabase
    .from("membership_roles")
    .select("membership_id, roles!inner(is_admin)")
    .in(
      "membership_id",
      spaceRows.map((r) => r.id),
    )
    .eq("roles.is_admin", true);
  if (adminRes.error) throw new Error(`readMySpaces (admin roles): ${adminRes.error.message}`);
  const adminMemberships = new Set(
    ((adminRes.data ?? []) as Array<{ membership_id: string }>).map((r) => r.membership_id),
  );

  const spaces = spaceRows.map((r) => ({
    id: r.organization_id,
    name: r.organizations!.name,
    personal: r.organizations!.kind === "personal",
    isAdmin: adminMemberships.has(r.id),
  }));
  return [...spaces.filter((s) => s.personal), ...spaces.filter((s) => !s.personal)];
}
