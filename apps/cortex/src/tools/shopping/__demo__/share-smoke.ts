/**
 * Smoke test for sharing a list (invite links, PR 5/5, ARCHITECTURE.md #57):
 * the ☰ menu's items, the refusal mapping, the link / WhatsApp addresses, and
 * the core against a fake database (the org comes from the LIST, never input).
 * Run: pnpm --filter @platform/cortex smoke:shopping-share
 *
 * No network, no database. The real functions are covered by
 * scripts/verify-shopping-share.ts on a throwaway Docker Postgres.
 */
import assert from "node:assert/strict";
import {
  canRemove,
  createInviteRefusal,
  inviteUrl,
  leaveRefusal,
  listMenuKeys,
  memberLabel,
  removeMemberRefusal,
  whatsappShareHref,
} from "../share";
import {
  createListInvite,
  getListSharing,
  listOpenInvites,
  removeListMember,
  type ShareDb,
} from "../share-core";
import he from "../i18n/he.json";
import en from "../i18n/en.json";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

type Answer = { data: unknown; error: { message: string } | null };
function fakeDb(orgId: string | null, answers: Record<string, Answer>) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db: ShareDb = {
    rpc(fn, args) {
      calls.push([fn, args]);
      return Promise.resolve(answers[fn] ?? { data: null, error: { message: "unexpected" } });
    },
    listOrgId: async () => orgId,
  };
  return { db, calls };
}

async function main(): Promise<void> {
  // --- the menu -------------------------------------------------------------
  await check("a manager gets everything, in order", () => {
    assert.deepEqual(listMenuKeys({ canManage: true, typesAvailable: true }), [
      "rename", "type", "clear", "invite", "openLinks", "members", "leave", "delete",
    ]);
  });
  await check("a plain member: no rename, no delete, no sharing; leave stays", () => {
    assert.deepEqual(listMenuKeys({ canManage: false, typesAvailable: true }), ["type", "clear", "leave"]);
  });
  await check("no types table → no 'type' item", () => {
    assert.ok(!listMenuKeys({ canManage: true, typesAvailable: false }).includes("type"));
  });

  // --- refusals -----------------------------------------------------------------
  await check("create_invite_link refusals", () => {
    assert.equal(createInviteRefusal("invite_not_allowed"), "notAllowed");
    assert.equal(createInviteRefusal("invite_too_many_open_links"), "tooMany");
    assert.equal(createInviteRefusal("invite_org_wrong_kind"), null);
    assert.equal(createInviteRefusal("x invite_not_allowed"), null); // exact only
  });
  await check("remove_org_member refusals", () => {
    assert.equal(removeMemberRefusal("member_remove_manager"), "manager");
    assert.equal(removeMemberRefusal("member_remove_self"), "self");
    assert.equal(removeMemberRefusal("member_not_found"), "notFound");
    assert.equal(removeMemberRefusal("member_remove_not_allowed"), "notAllowed");
    assert.equal(removeMemberRefusal("boom"), null);
  });
  await check("leave refusals (@platform/auth keys)", () => {
    assert.equal(leaveRefusal("cannotLeaveLastOrg"), "lastOrg");
    assert.equal(leaveRefusal("lastAdminMustHandOff"), "lastAdmin");
    assert.equal(leaveRefusal("notAllowed"), "notMember");
    assert.equal(leaveRefusal("leaveFailed"), null);
    assert.equal(leaveRefusal("toString"), null); // not an inherited key
  });

  // --- addresses ----------------------------------------------------------------
  await check("invite URL", () => {
    assert.equal(inviteUrl("https://app.example/", "abc"), "https://app.example/i/abc");
  });
  await check("WhatsApp share address encodes the whole message", () => {
    assert.equal(whatsappShareHref("a b&c"), "https://wa.me/?text=a%20b%26c");
  });
  await check("member label and who can be removed", () => {
    const m = { userId: "u", name: "  ", isManager: false, isSelf: false };
    assert.equal(memberLabel(m, "no name"), "no name");
    assert.equal(canRemove(m), true);
    assert.equal(canRemove({ ...m, isManager: true }), false);
    assert.equal(canRemove({ ...m, isSelf: true }), false);
  });

  // --- the core against a fake database ------------------------------------------
  await check("sharing: a list I cannot read → no access, no function called", async () => {
    const { db, calls } = fakeDb(null, {});
    assert.deepEqual(await getListSharing(db, "L"), { hasAccess: false, canManage: false, members: [] });
    assert.equal(calls.length, 0);
  });
  await check("sharing: removed member (member_not_allowed) → no access", async () => {
    const { db } = fakeDb("org", { get_org_member_names: { data: null, error: { message: "member_not_allowed" } } });
    assert.equal((await getListSharing(db, "L")).hasAccess, false);
  });
  const rows = [
    { user_id: "a", display_name: "Dana", is_manager: true, is_self: false },
    { user_id: "b", display_name: null, is_manager: false, is_self: true },
  ];
  await check("sharing: plain member → access, not a manager, no member list", async () => {
    const { db, calls } = fakeDb("org-1", { get_org_member_names: { data: rows, error: null } });
    assert.deepEqual(await getListSharing(db, "L"), { hasAccess: true, canManage: false, members: [] });
    assert.deepEqual(calls[0], ["get_org_member_names", { p_org_id: "org-1" }]);
  });
  await check("sharing: manager → the member list", async () => {
    const managerRows = rows.map((r) => ({ ...r, is_self: r.user_id === "a" }));
    const { db } = fakeDb("org-1", { get_org_member_names: { data: managerRows, error: null } });
    const s = await getListSharing(db, "L");
    assert.equal(s.canManage, true);
    assert.deepEqual(s.members.map((m) => [m.userId, m.name, m.isManager, m.isSelf]), [
      ["a", "Dana", true, true],
      ["b", null, false, false],
    ]);
  });
  await check("create: the org comes from the list; the code comes back", async () => {
    const { db, calls } = fakeDb("org-9", { create_invite_link: { data: "CODE", error: null } });
    assert.deepEqual(await createListInvite(db, "list-9"), { code: "CODE" });
    assert.deepEqual(calls[0], ["create_invite_link", { p_org_id: "org-9", p_tool_key: "shopping", p_target_id: "list-9" }]);
  });
  await check("create: 'too many' is a refusal, other errors throw (no code in them)", async () => {
    const tooMany = fakeDb("o", { create_invite_link: { data: null, error: { message: "invite_too_many_open_links" } } });
    assert.deepEqual(await createListInvite(tooMany.db, "l"), { error: "tooMany" });
    const odd = fakeDb("o", { create_invite_link: { data: null, error: { message: "invite_org_wrong_kind" } } });
    await assert.rejects(() => createListInvite(odd.db, "l"));
  });
  await check("create on a list I cannot read → throws, nothing called", async () => {
    const { db, calls } = fakeDb(null, {});
    await assert.rejects(() => createListInvite(db, "l"));
    assert.equal(calls.length, 0);
  });
  await check("open links → ISO times", async () => {
    const { db } = fakeDb("o", {
      list_open_invite_links: {
        data: [{ code: "c", expires_at: new Date("2026-12-20T10:00:00Z"), created_at: "2026-12-13T10:00:00Z" }],
        error: null,
      },
    });
    assert.deepEqual(await listOpenInvites(db, "l"), [
      { code: "c", expiresAt: "2026-12-20T10:00:00.000Z", createdAt: "2026-12-13T10:00:00Z" },
    ]);
  });
  await check("remove: a manager is a refusal", async () => {
    const { db } = fakeDb("o", { remove_org_member: { data: null, error: { message: "member_remove_manager" } } });
    assert.deepEqual(await removeListMember(db, "l", "u"), { error: "manager" });
  });

  // --- texts ----------------------------------------------------------------------
  await check("every new text exists in Hebrew and English", () => {
    const keys = Object.keys(he).filter((k) => !(k in en));
    assert.deepEqual(keys, []);
    assert.deepEqual(Object.keys(en).filter((k) => !(k in he)), []);
    assert.equal(he.noAccessTitle, "כבר אין לך גישה לרשימה הזו");
    assert.ok(he.inviteMessage.includes("{link}") && en.inviteMessage.includes("{link}"));
  });

  console.log(`\n${passed} checks passed`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
