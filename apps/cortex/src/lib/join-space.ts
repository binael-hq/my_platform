/**
 * After a successful join through an invite link (ARCHITECTURE.md #65): which
 * space the joiner works in, and where the tool is added. Pure — no server
 * imports — so the invite smoke test drives exactly this.
 *
 * A list is never the active org. The rules:
 *  - The active org (as requireSession resolves it: the ORG_COOKIE if it names
 *    one of the user's memberships, else the earliest membership) is `general`
 *    → keep the cookie as it is, add the tool there.
 *  - It is NOT `general` (e.g. a `shopping_list` cookie left by the old join,
 *    which made the list active) and the user HAS a `general` org → back to
 *    their first `general` org: clear the cookie when that org is already the
 *    default (the earliest membership), else point the cookie at it. Add the
 *    tool there — never in the list.
 *  - No `general` org at all → change nothing, add the tool nowhere: the list
 *    just opens (it is their only kind of org).
 */

/** One active membership of the joiner, EARLIEST FIRST (requireSession's order). */
export interface JoinSpaceMembership {
  orgId: string;
  /** `organizations.kind`; null when it could not be read (treated as not general). */
  kind: string | null;
}

export type JoinSpaceCookie = { action: "keep" } | { action: "clear" } | { action: "set"; orgId: string };

export interface JoinSpacePlan {
  cookie: JoinSpaceCookie;
  /** The general org to add the tool in, or null: add it nowhere. */
  installOrgId: string | null;
}

export function planJoinSpace(input: {
  memberships: readonly JoinSpaceMembership[];
  cookie: string | null | undefined;
}): JoinSpacePlan {
  const { memberships, cookie } = input;
  const nothing: JoinSpacePlan = { cookie: { action: "keep" }, installOrgId: null };
  if (memberships.length === 0) return nothing;

  const active = (cookie ? memberships.find((m) => m.orgId === cookie) : undefined) ?? memberships[0]!;
  if (active.kind === "general") return { cookie: { action: "keep" }, installOrgId: active.orgId };

  const firstGeneral = memberships.find((m) => m.kind === "general");
  if (!firstGeneral) return nothing;

  const isDefault = memberships[0]!.orgId === firstGeneral.orgId;
  return {
    cookie: isDefault ? { action: "clear" } : { action: "set", orgId: firstGeneral.orgId },
    installOrgId: firstGeneral.orgId,
  };
}
