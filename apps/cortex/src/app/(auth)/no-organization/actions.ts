"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ensurePersonalOrganization } from "@platform/auth";
import { getActingUser } from "@/lib/acting-user";
import { ORG_COOKIE } from "@/lib/cookies";
import { createCortexAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * "Create my personal space" on /no-organization (ARCHITECTURE.md #71) — the
 * manual retry of requireSession()'s safety net (#66), for the rare user it
 * could not help.
 *
 * IDENTITY ALONE, like /verify-email's action: this page is where
 * requireSession() sends a user with no org, so calling it here would loop.
 * The caller comes from the session cookie (getActingUser — the #67 gate),
 * never from the browser; the form sends nothing.
 *
 * No new permission: it calls the SAME ensurePersonalOrganization every path
 * uses (service client, idempotent, one space per user by a unique index), and
 * it can only ever make or return the CALLER's own space. Called by someone who
 * already has one, it changes nothing and just takes them home.
 *
 * Success → the space becomes the active org, then "/". Failure → "failed",
 * which the screen shows as one translated line; no raw error.
 */
export async function createPersonalSpaceAction(): Promise<"failed"> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect("/login");
  const user = await getActingUser(supabase);
  if (!user) redirect("/login");

  let spaceId: string | null = null;
  try {
    const res = await ensurePersonalOrganization(createCortexAdminClient(), user.id);
    if (!res.error) spaceId = res.organizationId;
  } catch (err) {
    console.error("createPersonalSpaceAction failed", err);
  }
  if (!spaceId) return "failed";

  // The space must be one the user can actually enter: ensurePersonalOrganization
  // finds an existing space by its owner alone, so a space whose membership (or
  // which itself) was soft-deleted would "succeed" here, and requireSession()
  // would send the user straight back with no message. Ask through the user's
  // own RLS client — the same read requireSession() does — and say "failed".
  const live = await supabase
    .from("memberships")
    .select("id")
    .eq("user_id", user.id)
    .eq("organization_id", spaceId)
    .limit(1);
  if (live.error || (live.data ?? []).length === 0) return "failed";

  (await cookies()).set(ORG_COOKIE, spaceId, {
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
    sameSite: "lax",
  });
  redirect("/");
}
