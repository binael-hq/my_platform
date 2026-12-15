/**
 * Smoke test for the staff tool's join link / requests core (ARCHITECTURE.md
 * #68) with a fake client: which function each call reaches, with which
 * arguments (always the org given — ctx.orgId in the app), and how each answer
 * becomes a result. Run: pnpm --filter @platform/cortex smoke:staff-join
 *
 * No network, no database. The rules themselves are covered by
 * packages/db/scripts/verify-org-join-sql.ts on a throwaway Docker Postgres.
 */
import assert from "node:assert/strict";
import {
  createJoinLink,
  decideJoinRequest,
  decisionRefusal,
  getJoinLink,
  linkRefusal,
  listJoinRequests,
  revokeJoinLink,
  type JoinDb,
} from "../join-requests-core";
import { dictionaries } from "../../../i18n/dictionaries";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

const CODE = "AbCdEfGhIjKlMnOpQrStUvWxYz012-_9";
const ORG = "11111111-1111-1111-1111-111111111111";

function fake(answer: { data: unknown; error: { message: string } | null }) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const db: JoinDb = {
    rpc(fn, args) {
      calls.push({ fn, args });
      return Promise.resolve(answer);
    },
  };
  return { db, calls };
}

async function main(): Promise<void> {
  await check("getJoinLink: the org's open code, or null", async () => {
    const a = fake({ data: [{ code: CODE, created_at: "x" }], error: null });
    assert.deepEqual(await getJoinLink(a.db, ORG), { code: CODE });
    assert.deepEqual(a.calls, [{ fn: "get_org_join_link", args: { p_org_id: ORG } }]);
    assert.deepEqual(await getJoinLink(fake({ data: [], error: null }).db, ORG), { code: null });
    // Anything that is not a code's shape is never shown as a link.
    assert.deepEqual(await getJoinLink(fake({ data: [{ code: "javascript:x" }], error: null }).db, ORG), { code: null });
  });
  await check("link refusals come back as results; other errors throw without the code", async () => {
    assert.deepEqual(await getJoinLink(fake({ data: null, error: { message: "join_not_allowed" } }).db, ORG), {
      error: "notAllowed",
    });
    assert.deepEqual(await createJoinLink(fake({ data: null, error: { message: "join_org_not_business" } }).db, ORG), {
      error: "notBusiness",
    });
    await assert.rejects(
      createJoinLink(fake({ data: null, error: { message: `boom ${CODE}` } }).db, ORG),
      (e: Error) => !e.message.includes(CODE),
    );
  });
  await check("createJoinLink returns the new code; a bad answer throws", async () => {
    const a = fake({ data: CODE, error: null });
    assert.deepEqual(await createJoinLink(a.db, ORG), { code: CODE });
    assert.deepEqual(a.calls, [{ fn: "create_org_join_link", args: { p_org_id: ORG } }]);
    await assert.rejects(createJoinLink(fake({ data: null, error: null }).db, ORG));
  });
  await check("revokeJoinLink calls revoke_org_join_link for the org", async () => {
    const a = fake({ data: null, error: null });
    assert.deepEqual(await revokeJoinLink(a.db, ORG), { revoked: true });
    assert.deepEqual(a.calls, [{ fn: "revoke_org_join_link", args: { p_org_id: ORG } }]);
  });
  await check("listJoinRequests maps rows; a non-manager gets []", async () => {
    const a = fake({
      data: [
        { id: "r1", user_id: "u1", display_name: "Dana", email: "d@example.com", phone: "972501112233", created_at: new Date("2026-12-15T10:00:00Z") },
        { id: "r2", user_id: "u2", display_name: null, email: null, phone: null, created_at: "2026-12-15T09:00:00Z" },
      ],
      error: null,
    });
    const rows = await listJoinRequests(a.db, ORG);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
      id: "r1",
      userId: "u1",
      displayName: "Dana",
      email: "d@example.com",
      phone: "972501112233",
      createdAt: "2026-12-15T10:00:00.000Z",
    });
    assert.equal(rows[1]?.email, null);
    assert.deepEqual(await listJoinRequests(fake({ data: null, error: { message: "join_not_allowed" } }).db, ORG), []);
  });
  await check("decideJoinRequest: the right function with the request id only", async () => {
    const a = fake({ data: null, error: null });
    assert.deepEqual(await decideJoinRequest(a.db, "r1", "approve"), { done: true });
    const b = fake({ data: null, error: null });
    await decideJoinRequest(b.db, "r1", "reject");
    assert.deepEqual(a.calls, [{ fn: "approve_org_join_request", args: { p_request_id: "r1" } }]);
    assert.deepEqual(b.calls, [{ fn: "reject_org_join_request", args: { p_request_id: "r1" } }]);
  });
  await check("decision refusals, including the role guard, become results", async () => {
    assert.equal(decisionRefusal("join_request_not_found"), "notFound");
    assert.equal(decisionRefusal("join_request_not_pending"), "notPending");
    assert.equal(decisionRefusal("join_no_member_role"), "noMemberRole");
    assert.equal(decisionRefusal("join_returning_last_admin"), "returningLastAdmin");
    assert.equal(
      decisionRefusal('Not allowed to assign the role "Member" — you must hold an admin role in this organization, or hold that role yourself.'),
      "notAllowed",
    );
    assert.equal(decisionRefusal("something else"), null);
    assert.equal(linkRefusal("join_not_allowedX"), null);
    assert.deepEqual(
      await decideJoinRequest(fake({ data: null, error: { message: "join_request_not_found" } }).db, "r", "approve"),
      { error: "notFound" },
    );
  });
  await check("every staff join text exists in he and en", () => {
    const he = dictionaries.he.staff as Record<string, string>;
    const en = dictionaries.en.staff as Record<string, string>;
    for (const k of Object.keys(he).filter((k) => k.startsWith("join") || k === "tabJoin")) {
      assert.ok(en[k], `en.staff.${k}`);
    }
    assert.ok(he.joinMessage?.includes("{link}") && en.joinMessage?.includes("{link}"));
  });

  console.log(`\n${passed} checks passed`);
}

main().catch((err: unknown) => {
  console.error("SMOKE FAILED:", err);
  process.exit(1);
});
