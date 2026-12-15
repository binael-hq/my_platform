/**
 * Joining a business by link — the app side, pure (ARCHITECTURE.md #68).
 *
 * The database owns every rule (20261216000001: `get_public_org_invite`,
 * `request_org_join`, …). This file only shapes what the `/i/<code>` page and
 * the request action need around them: the page state for a business link,
 * the answer of a tap, and which translated line each refusal becomes. Pure,
 * no server imports: used by the page, the action, the staff tool and a smoke
 * test (src/lib/__demo__/org-join-smoke.ts).
 *
 * The link is the same `/i/<code>` as a list invite (#64); the page tries the
 * list preview first, then this one. A code is a secret: never logged.
 */
import type { MessageKey } from "@/i18n";
import { invitePath } from "./invite-links";

/** One row of `get_public_org_invite` (always exactly one row). */
export interface PublicOrgInviteRow {
  org_name: string | null;
  inviter_name: string | null;
  is_valid: boolean;
}

/** The business half of the invite page, or null when the row is not a valid business link. */
export type BusinessInviteState =
  | { kind: "businessSignedOut"; orgName: string; inviterName: string | null }
  | { kind: "businessSignedIn"; orgName: string; inviterName: string | null };

/**
 * What the page shows for a business link. Null = not a valid business link
 * (the page then shows the one "no longer valid" line). A valid row with no
 * name (should not happen) is treated as invalid rather than shown blank.
 */
export function businessInviteState(
  row: PublicOrgInviteRow | null,
  signedIn: boolean,
): BusinessInviteState | null {
  const orgName = row?.org_name?.trim() ?? "";
  if (!row || !row.is_valid || !orgName) return null;
  const inviterName = row.inviter_name?.trim() || null;
  return signedIn
    ? { kind: "businessSignedIn", orgName, inviterName }
    : { kind: "businessSignedOut", orgName, inviterName };
}

/** Every refusal `request_org_join` raises, as its exact message. */
const REQUEST_ERRORS = ["join_invalid", "join_staff_account", "join_too_many_pending"] as const;
export type OrgJoinRequestError = (typeof REQUEST_ERRORS)[number];

/** An error message → its code, or null for anything else. Exact match on purpose. */
export function orgJoinRequestError(message: string | null | undefined): OrgJoinRequestError | null {
  const m = (message ?? "").trim();
  return (REQUEST_ERRORS as readonly string[]).includes(m) ? (m as OrgJoinRequestError) : null;
}

/**
 * The translated line for a refused tap. A dead link (unknown, cancelled, its
 * creator no longer a manager, not a business) is the SAME line the page shows
 * for every dead link. Never the raw database message.
 */
export function orgJoinRequestErrorKey(code: OrgJoinRequestError | null): MessageKey {
  switch (code) {
    case "join_invalid":
      return "invite.invalid";
    case "join_staff_account":
      return "invite.businessAskManager";
    case "join_too_many_pending":
      return "invite.businessTooMany";
    default:
      return "invite.errorFailed";
  }
}

/** The one method used — satisfied by a Supabase client. */
export interface OrgJoinRpcClient {
  rpc(
    fn: "request_org_join",
    args: { p_code: string },
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export type OrgJoinRequestResult =
  /** A pending request exists now (new, or already waiting). No access yet. */
  | { ok: true; status: "pending" }
  /** Rejected through this same link: nothing new until the manager makes a new link. */
  | { ok: true; status: "declined" }
  /** Already an active member: open the business. */
  | { ok: true; status: "member"; orgId: string }
  | { ok: false; notAuthenticated: true }
  | { ok: false; notAuthenticated: false; code: OrgJoinRequestError | null };

/**
 * "Continue" on a business link: one call to `request_org_join` as the signed-in
 * user (the RLS client — their own JWT; the database must see the real person).
 * Every rule lives in that function; nothing here re-checks or adds to it.
 */
export async function requestOrgJoinCore(client: OrgJoinRpcClient, code: string): Promise<OrgJoinRequestResult> {
  const res = await client.rpc("request_org_join", { p_code: code });
  if (res.error) {
    if (res.error.message.trim() === "join_not_authenticated") return { ok: false, notAuthenticated: true };
    return { ok: false, notAuthenticated: false, code: orgJoinRequestError(res.error.message) };
  }
  const row = (Array.isArray(res.data) ? res.data[0] : null) as
    | { status?: unknown; org_id?: unknown }
    | null
    | undefined;
  if (row?.status === "pending") return { ok: true, status: "pending" };
  if (row?.status === "declined") return { ok: true, status: "declined" };
  if (row?.status === "member" && typeof row.org_id === "string" && row.org_id) {
    return { ok: true, status: "member", orgId: row.org_id };
  }
  return { ok: false, notAuthenticated: false, code: null };
}

/** The full join link for a code, on this site's origin (the manager's screen). */
export function orgJoinUrl(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}${invitePath(code)}`;
}
