/**
 * Smoke test for joining a business by link, the app side (ARCHITECTURE.md
 * #68): the page state of a business link, the answers of a tap
 * (`requestOrgJoinCore` with a fake client), and which line each refusal
 * becomes. Run: pnpm --filter @platform/cortex smoke:org-join
 *
 * No network, no database. The database rules are covered by
 * packages/db/scripts/verify-org-join-sql.ts on a throwaway Docker Postgres.
 */
import assert from "node:assert/strict";
import {
  businessInviteState,
  orgJoinRequestError,
  orgJoinRequestErrorKey,
  orgJoinUrl,
  requestOrgJoinCore,
  type OrgJoinRpcClient,
} from "../org-join";
import { dictionaries } from "../../i18n/dictionaries";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

const CODE = "AbCdEfGhIjKlMnOpQrStUvWxYz012-_9";

function fakeClient(answer: { data: unknown; error: { message: string } | null }) {
  const calls: Array<{ fn: string; args: unknown }> = [];
  const client: OrgJoinRpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args });
      return Promise.resolve(answer);
    },
  };
  return { client, calls };
}

async function main(): Promise<void> {
  // --- page state -------------------------------------------------------------
  await check("a valid business row → signed-out / signed-in states with the names", () => {
    const row = { org_name: "  Café Dana ", inviter_name: " Dana ", is_valid: true };
    assert.deepEqual(businessInviteState(row, false), {
      kind: "businessSignedOut",
      orgName: "Café Dana",
      inviterName: "Dana",
    });
    assert.deepEqual(businessInviteState(row, true), {
      kind: "businessSignedIn",
      orgName: "Café Dana",
      inviterName: "Dana",
    });
  });
  await check("no inviter name → null inviter (the title without a name)", () => {
    const s = businessInviteState({ org_name: "X", inviter_name: "  ", is_valid: true }, true);
    assert.equal(s?.inviterName, null);
  });
  await check("invalid, missing or nameless rows → null (the one 'no longer valid' line)", () => {
    assert.equal(businessInviteState(null, true), null);
    assert.equal(businessInviteState({ org_name: "X", inviter_name: "Y", is_valid: false }, true), null);
    assert.equal(businessInviteState({ org_name: " ", inviter_name: "Y", is_valid: true }, false), null);
    assert.equal(businessInviteState({ org_name: null, inviter_name: null, is_valid: false }, false), null);
  });

  // --- the tap -------------------------------------------------------------------
  await check("the core calls request_org_join with the code only", async () => {
    const { client, calls } = fakeClient({ data: [{ status: "pending", org_id: null }], error: null });
    const r = await requestOrgJoinCore(client, CODE);
    assert.deepEqual(r, { ok: true, status: "pending" });
    assert.deepEqual(calls, [{ fn: "request_org_join", args: { p_code: CODE } }]);
  });
  await check("'declined' → declined (rejected through this link)", async () => {
    const { client } = fakeClient({ data: [{ status: "declined", org_id: null }], error: null });
    assert.deepEqual(await requestOrgJoinCore(client, CODE), { ok: true, status: "declined" });
    assert.ok(dictionaries.he.invite.requestDeclined.length > 0);
  });
  await check("'member' with an org → open the business", async () => {
    const { client } = fakeClient({ data: [{ status: "member", org_id: "org-1" }], error: null });
    assert.deepEqual(await requestOrgJoinCore(client, CODE), { ok: true, status: "member", orgId: "org-1" });
  });
  await check("'member' without an org, an empty or unknown answer → a generic failure", async () => {
    for (const data of [[{ status: "member", org_id: null }], [], null, [{ status: "approved" }]]) {
      const { client } = fakeClient({ data, error: null });
      assert.deepEqual(await requestOrgJoinCore(client, CODE), { ok: false, notAuthenticated: false, code: null });
    }
  });
  await check("not signed in (the database says so) → notAuthenticated", async () => {
    const { client } = fakeClient({ data: null, error: { message: "join_not_authenticated" } });
    assert.deepEqual(await requestOrgJoinCore(client, CODE), { ok: false, notAuthenticated: true });
  });
  await check("each refusal keeps its code; anything else is null", async () => {
    for (const code of ["join_invalid", "join_staff_account", "join_too_many_pending"] as const) {
      const { client } = fakeClient({ data: null, error: { message: code } });
      assert.deepEqual(await requestOrgJoinCore(client, CODE), { ok: false, notAuthenticated: false, code });
    }
    const { client } = fakeClient({ data: null, error: { message: "permission denied for function request_org_join" } });
    assert.deepEqual(await requestOrgJoinCore(client, CODE), { ok: false, notAuthenticated: false, code: null });
  });
  await check("error codes match exactly, never by substring", () => {
    assert.equal(orgJoinRequestError(" join_invalid "), "join_invalid");
    assert.equal(orgJoinRequestError("xx join_invalid"), null);
    assert.equal(orgJoinRequestError(null), null);
  });

  // --- the lines ----------------------------------------------------------------
  await check("a dead link is the page's one line; phone account → ask the manager", () => {
    assert.equal(orgJoinRequestErrorKey("join_invalid"), "invite.invalid");
    assert.equal(orgJoinRequestErrorKey("join_staff_account"), "invite.businessAskManager");
    assert.equal(orgJoinRequestErrorKey("join_too_many_pending"), "invite.businessTooMany");
    assert.equal(orgJoinRequestErrorKey(null), "invite.errorFailed");
  });
  await check("the Hebrew lines say what the decisions say", () => {
    assert.equal(dictionaries.he.invite.requestSent, "הבקשה נשלחה, מחכים לאישור המנהל");
    assert.equal(dictionaries.he.invite.businessAskManager, "בקש מהמנהל להוסיף אותך");
    assert.ok(dictionaries.he.invite.businessTitle.includes("{org}"));
    assert.ok(dictionaries.en.invite.businessTitle.includes("{org}"));
  });
  await check("the join link is /i/<code> on the site's origin", () => {
    assert.equal(orgJoinUrl("https://cortex.binael.co", CODE), `https://cortex.binael.co/i/${CODE}`);
    assert.equal(orgJoinUrl("https://cortex.binael.co/", CODE), `https://cortex.binael.co/i/${CODE}`);
  });

  console.log(`\n${passed} checks passed`);
}

main().catch((err: unknown) => {
  console.error("SMOKE FAILED:", err);
  process.exit(1);
});
