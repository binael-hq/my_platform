/**
 * Shopping — sharing a list (invite links, PR 5/5, ARCHITECTURE.md #57).
 * Pure: types, the ☰ menu's choice of items, the database refusals → results,
 * and the invite link's address / WhatsApp message. No server imports — used by
 * the server core, the screens and the smoke test (__demo__/share-smoke.ts).
 *
 * Every rule lives in the database (#40, #41, 20261215000007) and, for rename
 * and delete, in a server check too; this file only shapes what the screens
 * need. The menu hides what a person may not do; the server and the database
 * refuse it anyway.
 */

/** One active member of the list's org, as the member list shows them. */
export interface ListMember {
  userId: string;
  /** Display name; null when the person never set one (never an email). */
  name: string | null;
  /** Holds members.manage in the list's org: invites, removes, renames, deletes. */
  isManager: boolean;
  isSelf: boolean;
}

/**
 * What the signed-in person may do with one list. `hasAccess` false = not (or no
 * longer) a member: the screen says "you no longer have access".
 */
export interface ListSharing {
  hasAccess: boolean;
  canManage: boolean;
  /** The list's org is a `shopping_list` org — the only kind a link may open (#41). */
  canShare: boolean;
  /** Active members of the list's org, me included. */
  memberCount: number;
  /** Filled for managers only (the only ones the screen shows it to). */
  members: ListMember[];
  /**
   * false = the sharing functions are NOT in the database (20261215000007 not
   * applied yet): the menu from before sharing. Only a missing function says
   * so; any other failure is an error (the short menu).
   */
  available: boolean;
}

export const NO_ACCESS: ListSharing = {
  hasAccess: false,
  canManage: false,
  canShare: false,
  memberCount: 0,
  members: [],
  available: true,
};

/** The list is readable, but the database has no sharing functions yet. */
export const SHARING_MISSING: ListSharing = {
  hasAccess: true,
  canManage: false,
  canShare: false,
  memberCount: 0,
  members: [],
  available: false,
};

/**
 * Is this database error "the function does not exist"? PostgREST says
 * PGRST202 ("Could not find the function … in the schema cache"); Postgres
 * itself says 42883 ("function … does not exist"). Nothing else counts.
 */
export function isMissingFunction(error: { message: string; code?: string | null } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "PGRST202" || error.code === "42883") return true;
  return /could not find the function|function [^ ]+ does not exist/i.test(error.message);
}

/** One link that can still be used. Never its code: cancel goes by `id`. */
export interface OpenInvite {
  id: string;
  /** ISO time it stops working. */
  expiresAt: string;
  createdAt: string;
}

export type CreateInviteResult = { code: string } | { error: "notAllowed" | "tooMany" };
export type RemoveMemberResult =
  | { removed: true }
  | { error: "manager" | "self" | "notFound" | "notAllowed" };
export type LeaveListResult =
  | { left: true }
  | { error: "manager" | "soleMember" | "notMember" | "notList" };

/** The ☰ menu's items for a list, in order. */
export type ListMenuKey =
  | "rename"
  | "type"
  | "clear"
  | "invite"
  /** A dimmed "loading…" row where the sharing items will appear. */
  | "sharingLoading"
  | "openLinks"
  | "members"
  | "leave"
  | "delete";

/**
 * What the menu knows about the person: still asking, the sharing read failed
 * (network, server), or the answer (which may be "no sharing functions yet").
 */
export type MenuAccess = "loading" | "failed" | ListSharing;

/**
 * Which items the ☰ menu shows.
 *  - loading:     what every member may do (type, clear), then a dimmed
 *                 "loading…" row where "invite" would be — never rename /
 *                 delete / invite on a guess, and the menu does not look
 *                 finished while it is still asking.
 *  - failed:      only what every member may do (type, clear).
 *  - not available (the sharing functions are missing in the database):
 *                 exactly the menu from before sharing existed (rename, type,
 *                 clear, delete), no error. The server still checks
 *                 members.manage on rename / delete.
 *  - a manager:   rename, invite (only when the list can be shared), open
 *                 links, members, delete. No "leave": a list never stays
 *                 without its manager (they remove the others, then delete).
 *  - a member:    "leave" only while someone else stays on the list.
 */
export function listMenuKeys(opts: { access: MenuAccess; typesAvailable: boolean }): ListMenuKey[] {
  const { access, typesAvailable } = opts;
  const type: ListMenuKey[] = typesAvailable ? ["type"] : [];
  if (access === "loading") return [...type, "clear", "sharingLoading"];
  if (access === "failed") return [...type, "clear"];
  if (!access.available) return ["rename", ...type, "clear", "delete"];
  if (!access.hasAccess) return [...type, "clear"];
  if (access.canManage) {
    return [
      "rename",
      ...type,
      "clear",
      ...(access.canShare ? (["invite", "openLinks"] as const) : []),
      "members",
      "delete",
    ];
  }
  return [...type, "clear", ...(access.memberCount > 1 ? (["leave"] as const) : [])];
}

/** A database error message → the refusal it means (exact match), else null. */
function exact<T extends string>(message: string | null | undefined, map: Record<string, T>): T | null {
  const m = (message ?? "").trim();
  return Object.prototype.hasOwnProperty.call(map, m) ? (map[m] as T) : null;
}

/** `create_invite_link` refusals the screen explains; anything else is a failure. */
export function createInviteRefusal(message: string | null | undefined) {
  return exact(message, {
    invite_not_allowed: "notAllowed",
    invite_too_many_open_links: "tooMany",
  } as const);
}

/** `remove_org_member` refusals the screen explains; anything else is a failure. */
export function removeMemberRefusal(message: string | null | undefined) {
  return exact(message, {
    member_remove_manager: "manager",
    member_remove_self: "self",
    member_not_found: "notFound",
    member_remove_not_allowed: "notAllowed",
  } as const);
}

/** `leave_list_org` refusals the screen explains; anything else is a failure. */
export function leaveRefusal(message: string | null | undefined) {
  return exact(message, {
    leave_manager: "manager",
    leave_sole_member: "soleMember",
    leave_not_member: "notMember",
    leave_not_list: "notList",
  } as const);
}

/** The invite link itself, on this site. */
export function inviteUrl(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/i/${code}`;
}

/** "Send on WhatsApp": WhatsApp's own share address with the message filled in. */
export function whatsappShareHref(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

/** A member's name to show: the display name, or the given "no name" text. */
export function memberLabel(member: ListMember, noName: string): string {
  return member.name?.trim() || noName;
}

/** Only a non-manager who is not me can be removed (remove_org_member's rule). */
export function canRemove(member: ListMember): boolean {
  return !member.isManager && !member.isSelf;
}
