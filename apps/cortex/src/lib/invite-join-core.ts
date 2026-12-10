/**
 * The join itself: one call to `join_invite_link` (20261211000001,
 * ARCHITECTURE.md #54) as the signed-in user, and its answer turned into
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
 */
import { inviteDestination, joinErrorCode, type JoinErrorCode } from "./invite-links";

/** The one method used — satisfied by a Supabase client. */
export interface InviteRpcClient {
  rpc(
    fn: "join_invite_link",
    args: { p_code: string },
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export type JoinInviteResult =
  | { ok: true; orgId: string; destination: string }
  | { ok: false; notAuthenticated: true }
  | { ok: false; notAuthenticated: false; code: JoinErrorCode | null };

interface JoinRow {
  org_id: string | null;
  target_id: string | null;
  tool_key: string | null;
}

export async function joinInviteCore(
  client: InviteRpcClient,
  code: string,
): Promise<JoinInviteResult> {
  const res = await client.rpc("join_invite_link", { p_code: code });
  if (res.error) {
    if (res.error.message.trim() === "invite_not_authenticated") {
      return { ok: false, notAuthenticated: true };
    }
    return { ok: false, notAuthenticated: false, code: joinErrorCode(res.error.message) };
  }
  const row = (Array.isArray(res.data) ? res.data[0] : null) as JoinRow | null | undefined;
  if (!row?.org_id) return { ok: false, notAuthenticated: false, code: null };
  return {
    ok: true,
    orgId: row.org_id,
    destination: inviteDestination(row.tool_key, row.target_id),
  };
}
