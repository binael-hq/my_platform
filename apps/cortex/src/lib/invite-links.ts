/**
 * Invite links (`/i/<code>`), the app side — PR 4/5, ARCHITECTURE.md #65.
 *
 * The database owns every rule (#64: `get_public_invite`, `join_invite_link`).
 * This file only shapes what the page and the join action need around those two
 * functions: the code's shape, the addresses, the page state, and which
 * translated line each database error becomes. Pure, no server imports: used by
 * the page, the action and a smoke test (src/lib/__demo__/invite-links-smoke.ts).
 */
import type { MessageKey } from "@/i18n";
import { loginPathWithNext } from "./post-auth-next";

/** The code's shape, the same as the table's CHECK (20261215000004). */
const INVITE_CODE_SHAPE = /^[A-Za-z0-9_-]{32}$/;

/** True only for a string that could be a code. Anything else never reaches the DB. */
export function isInviteCode(raw: unknown): raw is string {
  return typeof raw === "string" && INVITE_CODE_SHAPE.test(raw);
}

/** The invite page's own address. Only ever built from a code that passed {@link isInviteCode}. */
export function invitePath(code: string): string {
  return `/i/${code}`;
}

/**
 * "Sign in" / "Sign up" from the invite page: /login with `next` = this page,
 * so the visitor comes back here after either (ARCHITECTURE.md #53). The login
 * page sanitises `next` again on arrival.
 */
export function inviteAuthHref(code: string, mode: "login" | "signup"): string {
  const login = loginPathWithNext(invitePath(code));
  return mode === "signup" ? login.replace("/login?", "/login?mode=signup&") : login;
}

/**
 * Where a successful join lands: the thing the link opened, inside its tool.
 * Only tools the database allows (#64: today `shopping`); anything else → Home.
 * The shopping route is spelled out here on purpose: tools/shopping/nav.ts is a
 * client module, and a server action cannot call a function exported from one.
 * Keep it in step with `SHOPPING_ROUTE` / `listHref` there.
 */
export function inviteDestination(toolKey: string | null, targetId: string | null): string {
  if (toolKey === "shopping" && targetId) {
    return `/tools/shopping?list=${encodeURIComponent(targetId)}`;
  }
  return "/";
}

/** One row of `get_public_invite` (always exactly one row). */
export interface PublicInviteRow {
  list_name: string | null;
  inviter_name: string | null;
  is_valid: boolean;
}

export type InvitePageState =
  /** Unknown, expired, used, revoked, malformed: ONE look for all of them. */
  | { kind: "invalid"; signedIn: boolean }
  /** The lookup itself failed (no env, network, migration not applied). */
  | { kind: "unavailable" }
  | { kind: "signedOut"; listName: string; inviterName: string | null }
  | { kind: "signedIn"; listName: string; inviterName: string | null };

/**
 * What the invite page shows. `row` is the lookup's result (null when the code
 * was never looked up because its shape is wrong); `failed` is a lookup error.
 * A valid link with no list name (should not happen: the DB checks the target)
 * is treated as invalid rather than shown with a blank name.
 */
export function invitePageState(input: {
  codeOk: boolean;
  failed: boolean;
  row: PublicInviteRow | null;
  signedIn: boolean;
}): InvitePageState {
  const { codeOk, failed, row, signedIn } = input;
  if (!codeOk) return { kind: "invalid", signedIn };
  if (failed) return { kind: "unavailable" };
  const listName = row?.list_name?.trim() ?? "";
  if (!row || !row.is_valid || !listName) return { kind: "invalid", signedIn };
  const inviterName = row.inviter_name?.trim() || null;
  return signedIn
    ? { kind: "signedIn", listName, inviterName }
    : { kind: "signedOut", listName, inviterName };
}

/**
 * How the join form asks. "join" = "Continue" (join_invite_link: may really
 * join and use the link). "memberOnly" = "Already joined? Open the list"
 * (open_invite_as_member: read-only, never joins, never uses a link; one
 * answer for every non-member). Only the exact value "memberOnly" selects it;
 * the "already joined" button is the only form that sends it.
 */
export type JoinMode = "join" | "memberOnly";
export const MEMBER_ONLY = "memberOnly";
export function joinModeFromForm(raw: unknown): JoinMode {
  return raw === MEMBER_ONLY ? "memberOnly" : "join";
}

/** Every refusal `join_invite_link` raises, as its exact message (20261215000004). */
const JOIN_ERRORS = [
  "invite_invalid",
  "invite_revoked",
  "invite_expired",
  "invite_used",
  "invite_inviter_lost_access",
  "invite_no_member_role",
  "invite_returning_last_admin",
] as const;
export type JoinErrorCode = (typeof JOIN_ERRORS)[number];

/**
 * A `join_invite_link` error message → its code, or null for anything else
 * (a network error, a missing function, a bug). Exact match on purpose: the
 * function raises these as the whole message; a substring match could pick a
 * code out of some unrelated text.
 */
export function joinErrorCode(message: string | null | undefined): JoinErrorCode | null {
  const m = (message ?? "").trim();
  return (JOIN_ERRORS as readonly string[]).includes(m) ? (m as JoinErrorCode) : null;
}

/**
 * The translated line for a failed join. Never the raw database message.
 *
 * A dead link — unknown, cancelled, expired, used, or its inviter no longer
 * allowed to invite — gets ONE line, the same the page shows, on "Continue"
 * too: a non-member learns nothing about why (review of #48). (A member never
 * gets these: join_invite_link lets a member through before those checks.)
 */
export function joinErrorKey(code: JoinErrorCode | null): MessageKey {
  switch (code) {
    case "invite_invalid":
    case "invite_revoked":
    case "invite_expired":
    case "invite_used":
    case "invite_inviter_lost_access":
      return "invite.invalid";
    case "invite_no_member_role":
      return "invite.errorCannotJoin";
    case "invite_returning_last_admin":
      return "invite.errorReturningLastAdmin";
    default:
      return "invite.errorFailed";
  }
}
