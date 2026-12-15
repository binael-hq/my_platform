/**
 * Smoke test for the invite page's logic (ARCHITECTURE.md #63): the code's
 * shape, the sign-in addresses (next), the page states, the error lines, and the
 * join core's handling of every `join_invite_link` answer (with a fake client).
 * Run: pnpm --filter @platform/cortex smoke:invite-links
 *
 * No network, no database — pure functions only. The real database is covered
 * by scripts/verify-invite-join.ts on a throwaway Docker Postgres.
 */
import assert from "node:assert/strict";
import {
  inviteAuthHref,
  inviteDestination,
  invitePageState,
  invitePath,
  isInviteCode,
  joinErrorCode,
  joinErrorKey,
  joinModeFromForm,
} from "../invite-links";
import { joinInviteCore, type InviteRpcClient } from "../invite-join-core";
import { readNext } from "../post-auth-next";
import { planJoinSpace } from "../join-space";
import { dictionaries } from "../../i18n/dictionaries";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

const CODE = "AbCdEfGhIjKlMnOpQrStUvWxYz012-_9"; // 32 base64url characters

async function main(): Promise<void> {
  // --- the code's shape ----------------------------------------------------
  await check("a 32-character base64url code is a code", () => {
    assert.equal(CODE.length, 32);
    assert.equal(isInviteCode(CODE), true);
  });
  for (const bad of ["", "abc", `${CODE}x`, CODE.slice(1), `${CODE.slice(1)}/`, `${CODE.slice(1)}.`, `${CODE.slice(1)}%`, null, 42]) {
    await check(`not a code: ${JSON.stringify(bad)}`, () => assert.equal(isInviteCode(bad), false));
  }

  // --- next: sign in / sign up come back to this page --------------------
  await check("sign-in link carries next=/i/<code>", () => {
    assert.equal(inviteAuthHref(CODE, "login"), `/login?next=%2Fi%2F${CODE}`);
  });
  await check("sign-up link opens signup and carries the same next", () => {
    assert.equal(inviteAuthHref(CODE, "signup"), `/login?mode=signup&next=%2Fi%2F${CODE}`);
  });
  await check("the login page accepts that next as is (the #53 sanitiser)", () => {
    const next = new URL(inviteAuthHref(CODE, "signup"), "http://x").searchParams.get("next");
    assert.equal(readNext(next), invitePath(CODE));
  });

  // --- where a join lands ---------------------------------------------------
  await check("shopping → that list in the shopping tool", () => {
    assert.equal(inviteDestination("shopping", "1234-ab"), "/tools/shopping?list=1234-ab");
  });
  await check("unknown tool or no target → Home", () => {
    assert.equal(inviteDestination("tasks", "x"), "/");
    assert.equal(inviteDestination("shopping", null), "/");
    assert.equal(inviteDestination(null, null), "/");
  });

  // --- page states ------------------------------------------------------------
  const valid = { list_name: "Groceries", inviter_name: "Dana", is_valid: true };
  await check("bad shape → invalid (never looked up)", () => {
    assert.deepEqual(invitePageState({ codeOk: false, failed: false, row: null, signedIn: false }), {
      kind: "invalid",
      signedIn: false,
    });
  });
  await check("unknown / expired / used → the SAME invalid state", () => {
    const dead = { list_name: null, inviter_name: null, is_valid: false };
    const a = invitePageState({ codeOk: true, failed: false, row: dead, signedIn: false });
    const b = invitePageState({ codeOk: true, failed: false, row: null, signedIn: false });
    const c = invitePageState({ codeOk: false, failed: false, row: null, signedIn: false });
    assert.deepEqual(a, b);
    assert.deepEqual(b, c);
  });
  await check("invalid keeps signedIn (for the 'already joined' button)", () => {
    const s = invitePageState({ codeOk: true, failed: false, row: null, signedIn: true });
    assert.deepEqual(s, { kind: "invalid", signedIn: true });
  });
  await check("a lookup error → unavailable, not invalid", () => {
    assert.deepEqual(invitePageState({ codeOk: true, failed: true, row: null, signedIn: false }), {
      kind: "unavailable",
    });
  });
  await check("valid + signed out → names, sign in / sign up", () => {
    assert.deepEqual(invitePageState({ codeOk: true, failed: false, row: valid, signedIn: false }), {
      kind: "signedOut",
      listName: "Groceries",
      inviterName: "Dana",
    });
  });
  await check("valid + signed in → Continue", () => {
    assert.equal(invitePageState({ codeOk: true, failed: false, row: valid, signedIn: true }).kind, "signedIn");
  });
  await check("valid but no list name → invalid (never a blank name)", () => {
    const s = invitePageState({ codeOk: true, failed: false, row: { ...valid, list_name: "  " }, signedIn: true });
    assert.equal(s.kind, "invalid");
  });
  await check("blank inviter name → null (the no-inviter headline)", () => {
    const s = invitePageState({ codeOk: true, failed: false, row: { ...valid, inviter_name: " " }, signedIn: false });
    assert.equal(s.kind === "signedOut" ? s.inviterName : "x", null);
  });

  // --- error lines --------------------------------------------------------------
  const expected: Record<string, string> = {
    invite_invalid: "invite.invalid",
    // A dead link, whatever the reason: the ONE line (review of #48).
    invite_revoked: "invite.invalid",
    invite_expired: "invite.invalid",
    invite_used: "invite.invalid",
    invite_inviter_lost_access: "invite.invalid",
    invite_no_member_role: "invite.errorCannotJoin",
    invite_returning_last_admin: "invite.errorReturningLastAdmin",
  };
  for (const [db, key] of Object.entries(expected)) {
    await check(`${db} → ${key}`, () => assert.equal(joinErrorKey(joinErrorCode(db)), key));
  }
  await check("anything else → the generic line (never the raw message)", () => {
    assert.equal(joinErrorCode('relation "x" does not exist'), null);
    assert.equal(joinErrorCode("oops invite_used"), null); // exact match only
    assert.equal(joinErrorCode(undefined), null);
    assert.equal(joinErrorKey(null), "invite.errorFailed");
  });
  await check("every invite key exists in Hebrew and English, and differs from the key", () => {
    for (const locale of ["he", "en"] as const) {
      const block = dictionaries[locale].invite as Record<string, string>;
      for (const key of [...Object.values(expected), "invite.errorFailed", "invite.title", "invite.titleNoInviter"]) {
        const text = block[key.replace("invite.", "")];
        assert.ok(typeof text === "string" && text.length > 0, `${locale} ${key}`);
      }
      assert.ok(block.title?.includes("{inviter}") && block.title.includes("{list}"));
    }
    assert.equal(dictionaries.he.invite.invalid, "הקישור כבר לא בתוקף – בקש קישור חדש");
  });

  // --- the join core against a fake client --------------------------------------
  const fake = (answer: { data: unknown; error: { message: string } | null }): InviteRpcClient & { calls: unknown[] } => {
    const calls: unknown[] = [];
    return {
      calls,
      rpc(fn, args) {
        calls.push([fn, args]);
        return Promise.resolve(answer);
      },
    };
  };
  await check("core: success → the org and the list's address", async () => {
    const c = fake({ data: [{ org_id: "org-1", target_id: "list-1", tool_key: "shopping" }], error: null });
    const r = await joinInviteCore(c, CODE);
    assert.deepEqual(r, { ok: true, orgId: "org-1", toolKey: "shopping", destination: "/tools/shopping?list=list-1" });
    assert.deepEqual(c.calls, [["join_invite_link", { p_code: CODE }]]);
  });
  await check("core: not authenticated → its own answer (the action sends to login)", async () => {
    const r = await joinInviteCore(fake({ data: null, error: { message: "invite_not_authenticated" } }), CODE);
    assert.deepEqual(r, { ok: false, notAuthenticated: true });
  });
  await check("core: a known refusal → its code", async () => {
    const r = await joinInviteCore(fake({ data: null, error: { message: "invite_returning_last_admin" } }), CODE);
    assert.deepEqual(r, { ok: false, notAuthenticated: false, code: "invite_returning_last_admin" });
  });
  // --- "Already joined? Open the list" (member only, never joins) ---------------
  await check("form mode: only the exact 'memberOnly' selects member-only", () => {
    assert.equal(joinModeFromForm("memberOnly"), "memberOnly");
    for (const other of [null, "", "join", "MEMBERONLY", "memberOnly ", 1]) {
      assert.equal(joinModeFromForm(other), "join");
    }
  });
  await check("member-only calls the READ-ONLY function, never join_invite_link", async () => {
    const c = fake({ data: [{ org_id: "org-1", target_id: "list-1", tool_key: "shopping" }], error: null });
    const r = await joinInviteCore(c, CODE, "memberOnly");
    assert.equal(r.ok, true);
    assert.deepEqual(c.calls, [["open_invite_as_member", { p_code: CODE }]]);
  });
  for (const dbError of ["invite_invalid", "invite_revoked", "invite_expired", "invite_used", "invite_inviter_lost_access", "boom"]) {
    await check(`member-only: '${dbError}' → the one 'no longer valid' line`, async () => {
      const r = await joinInviteCore(fake({ data: null, error: { message: dbError } }), CODE, "memberOnly");
      assert.ok(!r.ok && !r.notAuthenticated && joinErrorKey(r.code) === "invite.invalid", JSON.stringify(r));
    });
  }
  await check("member-only: no row → the same line", async () => {
    const r = await joinInviteCore(fake({ data: [], error: null }), CODE, "memberOnly");
    assert.ok(!r.ok && !r.notAuthenticated && joinErrorKey(r.code) === "invite.invalid");
  });

  await check("core: no row → generic failure", async () => {
    const r = await joinInviteCore(fake({ data: [], error: null }), CODE);
    assert.deepEqual(r, { ok: false, notAuthenticated: false, code: null });
  });

  // ---- After a join: the joiner's space (join-space.ts, ARCHITECTURE.md #63) ----
  const G = { orgId: "g1", kind: "general" };
  const G2 = { orgId: "g2", kind: "general" };
  const L = { orgId: "l1", kind: "shopping_list" };
  const L0 = { orgId: "l0", kind: "shopping_list" };
  await check("space: no cookie, own space first → keep, install there", () => {
    assert.deepEqual(planJoinSpace({ memberships: [G, L], cookie: undefined }), {
      cookie: { action: "keep" },
      installOrgId: "g1",
    });
  });
  await check("space: cookie on a general org → keep it, install there", () => {
    assert.deepEqual(planJoinSpace({ memberships: [G, G2, L], cookie: "g2" }), {
      cookie: { action: "keep" },
      installOrgId: "g2",
    });
  });
  await check("space: old cookie on a list, own space is the default → clear, install in own space", () => {
    assert.deepEqual(planJoinSpace({ memberships: [G, L], cookie: "l1" }), {
      cookie: { action: "clear" },
      installOrgId: "g1",
    });
  });
  await check("space: active is a list, own space is NOT the default → point the cookie at it", () => {
    assert.deepEqual(planJoinSpace({ memberships: [L0, G, L], cookie: undefined }), {
      cookie: { action: "set", orgId: "g1" },
      installOrgId: "g1",
    });
  });
  await check("space: a cookie for an org they are not in → the default decides", () => {
    assert.deepEqual(planJoinSpace({ memberships: [G, L], cookie: "elsewhere" }), {
      cookie: { action: "keep" },
      installOrgId: "g1",
    });
  });
  await check("space: no general org → change nothing, install nowhere", () => {
    assert.deepEqual(planJoinSpace({ memberships: [L], cookie: "l1" }), { cookie: { action: "keep" }, installOrgId: null });
    assert.deepEqual(planJoinSpace({ memberships: [L0, L], cookie: undefined }), { cookie: { action: "keep" }, installOrgId: null });
  });
  await check("space: unreadable kind is not general; no memberships → nothing", () => {
    assert.deepEqual(planJoinSpace({ memberships: [{ orgId: "x", kind: null }], cookie: undefined }), {
      cookie: { action: "keep" },
      installOrgId: null,
    });
    assert.deepEqual(planJoinSpace({ memberships: [], cookie: "g1" }), { cookie: { action: "keep" }, installOrgId: null });
  });

  console.log(`\n${passed} checks passed`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
