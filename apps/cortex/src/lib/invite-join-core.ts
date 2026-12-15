/**
 * The join itself: one call to `join_invite_link` (20261215000004,
 * ARCHITECTURE.md #64) as the signed-in user, and its answer turned into
 * "where to go" or "which error". Every rule lives in that function (one locked
 * transaction); nothing here re-checks or adds to it.
 *
 * Kept apart from the server action (app/(auth)/i/[code]/actions.ts), with a
 * one-method client type, so the local Docker harness
 * (apps/cortex/scripts/verify-invite-join.ts) can drive this exact code against
 * a throwaway Postgres. The action passes the RLS server client (the user's own
 * JWT, never the service key): the database must see the real joiner.
 *
 * The code is a secret: it is never logged here, and never put in an error.
 * Neither function writes to ai_log (they are not intents), so `redactInLog`
 * has nothing to do here.
 */
import { inviteDestination, joinErrorCode, type JoinErrorCode, type JoinMode } from "./invite-links";

/** The one method used — satisfied by a Supabase client. */
export interface InviteRpcClient {
  rpc(
    fn: "join_invite_link" | "open_invite_as_member",
    args: { p_code: string },
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export type JoinInviteResult =
  | { ok: true; orgId: string; toolKey: string | null; destination: string }
  | { ok: false; notAuthenticated: true }
  | { ok: false; notAuthenticated: false; code: JoinErrorCode | null };

interface JoinRow {
  org_id: string | null;
  target_id: string | null;
  tool_key: string | null;
}

/**
 * `mode` "join" (default) = "Continue": `join_invite_link`, which may really
 * join and use the link; each refusal keeps its own code.
 * `mode` "memberOnly" = "Already joined? Open the list": the READ-ONLY
 * `open_invite_as_member` (20261215000006) — never joins, never uses a link —
 * and EVERY refusal becomes `invite_invalid`, so a non-member learns nothing
 * about why (cancelled, expired, used, inviter without the right, unknown).
 */
export async function joinInviteCore(
  client: InviteRpcClient,
  code: string,
  mode: JoinMode = "join",
): Promise<JoinInviteResult> {
  const fn = mode === "memberOnly" ? "open_invite_as_member" : "join_invite_link";
  const res = await client.rpc(fn, { p_code: code });
  if (res.error) {
    if (res.error.message.trim() === "invite_not_authenticated") {
      return { ok: false, notAuthenticated: true };
    }
    if (mode === "memberOnly") return { ok: false, notAuthenticated: false, code: "invite_invalid" };
    return { ok: false, notAuthenticated: false, code: joinErrorCode(res.error.message) };
  }
  const row = (Array.isArray(res.data) ? res.data[0] : null) as JoinRow | null | undefined;
  if (!row?.org_id) {
    return { ok: false, notAuthenticated: false, code: mode === "memberOnly" ? "invite_invalid" : null };
  }
  return {
    ok: true,
    orgId: row.org_id,
    toolKey: row.tool_key,
    destination: inviteDestination(row.tool_key, row.target_id),
  };
}
