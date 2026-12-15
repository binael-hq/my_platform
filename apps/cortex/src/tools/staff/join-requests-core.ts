/**
 * Staff — the business's join link and its requests, the framework-free core
 * (ARCHITECTURE.md #68).
 *
 * Every call takes the org from the caller's ctx (`ctx.orgId`, from the
 * session — never from the browser) and goes to ONE database function on the
 * RLS client (the manager's own JWT). The functions (20261216000001) check
 * everything as that user: members.manage in THAT org, a business, the request
 * belongs to that org, the role guard on approval. Nothing here re-checks or
 * adds a rule; this file only turns answers into results the screen can show.
 *
 * Expected refusals come back as `{ error }` (the screen explains them);
 * anything else throws (the screen shows a generic failure).
 *
 * The code is a secret: never logged here, never put in an error. It is
 * returned to the manager's screen only (the intent redacts it from ai_log, and
 * #64's trigger is the second lock).
 *
 * The client is a one-method interface so the smoke test drives this exact code
 * with a fake (src/tools/staff/__demo__/join-requests-smoke.ts).
 */

export interface JoinDb {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string; code?: string | null } | null }>;
}

/** What the screen can show for a refusal. */
export type JoinLinkRefusal = "notAllowed" | "notBusiness";
export type JoinDecisionRefusal =
  | "notFound"
  | "notPending"
  | "notAllowed"
  | "notBusiness"
  | "returningLastAdmin"
  | "noMemberRole"
  | "staffAccount";

export interface JoinRequest {
  id: string;
  userId: string;
  displayName: string | null;
  /** Null unless the caller may see contacts (#60: an admin of a business). */
  email: string | null;
  phone: string | null;
  createdAt: string;
}

/** The exact message of each refusal the functions raise. */
const LINK_REFUSALS: Record<string, JoinLinkRefusal> = {
  join_not_allowed: "notAllowed",
  join_org_not_business: "notBusiness",
};
const DECISION_REFUSALS: Record<string, JoinDecisionRefusal> = {
  join_request_not_found: "notFound",
  join_request_not_pending: "notPending",
  join_org_not_business: "notBusiness",
  join_returning_last_admin: "returningLastAdmin",
  join_no_member_role: "noMemberRole",
  join_staff_account: "staffAccount",
};

/** A role-guard refusal (the manager may not confer the role) — the same words
 *  addMemberToOrg maps to "notAllowed" on a manual add. */
const ROLE_GUARD = /Not allowed to (assign|revoke) the role/;

export function linkRefusal(message: string): JoinLinkRefusal | null {
  return LINK_REFUSALS[message.trim()] ?? null;
}

export function decisionRefusal(message: string): JoinDecisionRefusal | null {
  const exact = DECISION_REFUSALS[message.trim()];
  if (exact) return exact;
  return ROLE_GUARD.test(message) ? "notAllowed" : null;
}

function failed(fn: string, message: string): Error {
  // The function name and the database's words — never a code (none is sent
  // to these functions except by the database's own answer, which we drop).
  return new Error(`staff (${fn}): ${message.replace(/[A-Za-z0-9_-]{32}/g, "[redacted]")}`);
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
const codeShape = /^[A-Za-z0-9_-]{32}$/;

/** The org's open join link, or null (none, or it is no longer valid). */
export async function getJoinLink(
  db: JoinDb,
  orgId: string,
): Promise<{ code: string | null } | { error: JoinLinkRefusal }> {
  const res = await db.rpc("get_org_join_link", { p_org_id: orgId });
  if (res.error) {
    const refusal = linkRefusal(res.error.message);
    if (refusal) return { error: refusal };
    throw failed("get_org_join_link", res.error.message);
  }
  const row = (Array.isArray(res.data) ? res.data[0] : null) as { code?: unknown } | null | undefined;
  const code = typeof row?.code === "string" && codeShape.test(row.code) ? row.code : null;
  return { code };
}

/** A new join link (the open one, if any, is cancelled in the same call). */
export async function createJoinLink(
  db: JoinDb,
  orgId: string,
): Promise<{ code: string } | { error: JoinLinkRefusal }> {
  const res = await db.rpc("create_org_join_link", { p_org_id: orgId });
  if (res.error) {
    const refusal = linkRefusal(res.error.message);
    if (refusal) return { error: refusal };
    throw failed("create_org_join_link", res.error.message);
  }
  if (typeof res.data !== "string" || !codeShape.test(res.data)) throw failed("create_org_join_link", "no code");
  return { code: res.data };
}

/** Cancel the open join link. Waiting requests stay for the manager to decide. */
export async function revokeJoinLink(
  db: JoinDb,
  orgId: string,
): Promise<{ revoked: true } | { error: JoinLinkRefusal }> {
  const res = await db.rpc("revoke_org_join_link", { p_org_id: orgId });
  if (res.error) {
    const refusal = linkRefusal(res.error.message);
    if (refusal) return { error: refusal };
    throw failed("revoke_org_join_link", res.error.message);
  }
  return { revoked: true };
}

interface RequestRow {
  id: string;
  user_id: string;
  display_name: string | null;
  email: string | null;
  phone: string | null;
  created_at: string | Date;
}

/** The waiting requests, newest first. A caller who may not manage → []. */
export async function listJoinRequests(db: JoinDb, orgId: string): Promise<JoinRequest[]> {
  const res = await db.rpc("list_org_join_requests", { p_org_id: orgId });
  if (res.error) {
    if (linkRefusal(res.error.message) === "notAllowed") return [];
    throw failed("list_org_join_requests", res.error.message);
  }
  return ((Array.isArray(res.data) ? res.data : []) as RequestRow[]).map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    displayName: r.display_name ?? null,
    email: r.email ?? null,
    phone: r.phone ?? null,
    createdAt: iso(r.created_at),
  }));
}

/** Approve (adds them as a manual add would) or reject one request. */
export async function decideJoinRequest(
  db: JoinDb,
  requestId: string,
  decision: "approve" | "reject",
): Promise<{ done: true } | { error: JoinDecisionRefusal }> {
  const fn = decision === "approve" ? "approve_org_join_request" : "reject_org_join_request";
  const res = await db.rpc(fn, { p_request_id: requestId });
  if (res.error) {
    const refusal = decisionRefusal(res.error.message);
    if (refusal) return { error: refusal };
    throw failed(fn, res.error.message);
  }
  return { done: true };
}
