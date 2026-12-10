/**
 * Shopping — sharing a list (invite links, PR 5/5, ARCHITECTURE.md #57).
 * Pure: types, the ☰ menu's choice of items, the database refusals → results,
 * and the invite link's address / WhatsApp message. No server imports — used by
 * the server core, the screens and the smoke test (__demo__/share-smoke.ts).
 *
 * Every rule lives in the database (#41 and 20261212000000); this file only
 * shapes what the screens need. The screens hide what a person may not do, and
 * the database refuses it anyway.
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
 * `members` is filled for managers only (the only ones who see the list).
 */
export interface ListSharing {
  hasAccess: boolean;
  canManage: boolean;
  members: ListMember[];
}

export const NO_ACCESS: ListSharing = { hasAccess: false, canManage: false, members: [] };

/** One link that can still be used. */
export interface OpenInvite {
  code: string;
  /** ISO time it stops working. */
  expiresAt: string;
  createdAt: string;
}

export type CreateInviteResult = { code: string } | { error: "notAllowed" | "tooMany" };
export type RemoveMemberResult =
  | { removed: true }
  | { error: "manager" | "self" | "notFound" | "notAllowed" };
export type LeaveListResult = { left: true } | { error: "lastOrg" | "lastAdmin" | "notMember" };

/** The ☰ menu's items for a list, in order. Managers get the sharing items. */
export type ListMenuKey =
  | "rename"
  | "type"
  | "clear"
  | "invite"
  | "openLinks"
  | "members"
  | "leave"
  | "delete";

/**
 * Which items the ☰ menu shows. Not a manager (or not known yet) → no rename,
 * no delete, no sharing items: the database refuses them (#40, #41) and the
 * menu does not offer them. "Leave" is for every member.
 */
export function listMenuKeys(opts: { canManage: boolean; typesAvailable: boolean }): ListMenuKey[] {
  const keys: ListMenuKey[] = [];
  if (opts.canManage) keys.push("rename");
  if (opts.typesAvailable) keys.push("type");
  keys.push("clear");
  if (opts.canManage) keys.push("invite", "openLinks", "members");
  keys.push("leave");
  if (opts.canManage) keys.push("delete");
  return keys;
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

/** `leaveOrganizationForCurrentUser` errors (@platform/auth) the screen explains. */
export function leaveRefusal(key: string | null | undefined) {
  return exact(key, {
    cannotLeaveLastOrg: "lastOrg",
    lastAdminMustHandOff: "lastAdmin",
    notAllowed: "notMember",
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
