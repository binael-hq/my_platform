/**
 * Smoke test for sharing a list (invite links, PR 5/5, ARCHITECTURE.md #57):
 * the ☰ menu's items in every state, the refusal mapping, the link / WhatsApp
 * addresses, the rename / delete server check, and the core against a fake
 * database (the org comes from the LIST, never from input).
 * Run: pnpm --filter @platform/cortex smoke:shopping-share
 *
 * No network, no database. The real functions (with #40's policies) are covered
 * by scripts/verify-shopping-share.ts on a throwaway Docker Postgres.
 */
import assert from "node:assert/strict";
import {
  NO_ACCESS,
  SHARING_MISSING,
  canRemove,
  isMissingFunction,
  createInviteRefusal,
  inviteUrl,
  leaveRefusal,
  listMenuKeys,
  memberLabel,
  removeMemberRefusal,
  whatsappShareHref,
  type ListSharing,
} from "../share";
import {
  NOT_LIST_MANAGER,
  createListInvite,
  getListSharing,
  leaveList,
  listOpenInvites,
  removeListMember,
  requireListManager,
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

type Answer = { data: unknown; error: { message: string; code?: string } | null };
function fakeDb(
  orgId: string | null,
  answers: Record<string, Answer>,
  opts: { kind?: string | null; manager?: boolean } = {},
) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const db: ShareDb = {
    rpc(fn, args) {
      calls.push([fn, args]);
      return Promise.resolve(answers[fn] ?? { data: null, error: { message: "unexpected" } });
    },
    listOrgId: async () => orgId,
    orgKind: async () => (opts.kind === undefined ? "shopping_list" : opts.kind),
    canManageOrg: async () => opts.manager === true,
  };
  return { db, calls };
}

const sharing = (over: Partial<ListSharing>): ListSharing => ({
  hasAccess: true,
  canManage: false,
  canShare: true,
  memberCount: 2,
  members: [],
  available: true,
  ...over,
});

async function main(): Promise<void> {
  // --- the menu -------------------------------------------------------------
  await check("a manager of a shareable list: no 'leave', everything else in order", () => {
    assert.deepEqual(listMenuKeys({ access: sharing({ canManage: true }), typesAvailable: true }), [
      "rename", "type", "clear", "invite", "openLinks", "members", "delete",
    ]);
  });
  await check("a manager alone on the list: still no 'leave' (delete is offered)", () => {
    const keys = listMenuKeys({ access: sharing({ canManage: true, memberCount: 1 }), typesAvailable: false });
    assert.ok(!keys.includes("leave") && keys.includes("delete"));
  });
  await check("a list that cannot be shared: no 'invite' / 'open links'", () => {
    const keys = listMenuKeys({ access: sharing({ canManage: true, canShare: false }), typesAvailable: false });
    assert.deepEqual(keys, ["rename", "clear", "members", "delete"]);
  });
  await check("a plain member with others on the list: leave, no rename / delete / sharing", () => {
    assert.deepEqual(listMenuKeys({ access: sharing({}), typesAvailable: true }), ["type", "clear", "leave"]);
  });
  await check("a plain member alone: no 'leave' (the list never stays empty)", () => {
    assert.deepEqual(listMenuKeys({ access: sharing({ memberCount: 1 }), typesAvailable: false }), ["clear"]);
  });
  await check("still loading: what every member may do, then a loading row (no invite yet)", () => {
    assert.deepEqual(listMenuKeys({ access: "loading", typesAvailable: true }), ["type", "clear", "sharingLoading"]);
    assert.deepEqual(listMenuKeys({ access: "loading", typesAvailable: false }), ["clear", "sharingLoading"]);
  });
  await check("the sharing functions missing in the database: the menu from before sharing", () => {
    assert.deepEqual(listMenuKeys({ access: SHARING_MISSING, typesAvailable: true }), ["rename", "type", "clear", "delete"]);
  });
  await check("any other failure (network, server): the short menu, no rename / delete", () => {
    assert.deepEqual(listMenuKeys({ access: "failed", typesAvailable: true }), ["type", "clear"]);
  });
  await check("'missing function' is only PGRST202 / 42883 / their words", () => {
    assert.equal(isMissingFunction({ message: "x", code: "PGRST202" }), true);
    assert.equal(isMissingFunction({ message: "x", code: "42883" }), true);
    assert.equal(isMissingFunction({ message: "Could not find the function public.get_org_member_names(p_org_id) in the schema cache" }), true);
    assert.equal(isMissingFunction({ message: "function public.get_org_member_names(uuid) does not exist" }), true);
    assert.equal(isMissingFunction({ message: "fetch failed" }), false);
    assert.equal(isMissingFunction({ message: "canceling statement due to statement timeout", code: "57014" }), false);
    assert.equal(isMissingFunction(null), false);
  });
  await check("no access: nothing that writes the list", () => {
    assert.deepEqual(listMenuKeys({ access: NO_ACCESS, typesAvailable: false }), ["clear"]);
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
  await check("leave_list_org refusals", () => {
    assert.equal(leaveRefusal("leave_manager"), "manager");
    assert.equal(leaveRefusal("leave_sole_member"), "soleMember");
    assert.equal(leaveRefusal("leave_not_member"), "notMember");
    assert.equal(leaveRefusal("leave_not_list"), "notList");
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

  // --- the rename / delete server check --------------------------------------------
  await check("server check: a manager passes, and gets the list's org", async () => {
    const { db } = fakeDb("org-7", {}, { manager: true });
    assert.equal(await requireListManager(db, "L"), "org-7");
  });
  await check("server check: a non-manager is refused before any write", async () => {
    const { db, calls } = fakeDb("org-7", {}, { manager: false });
    await assert.rejects(() => requireListManager(db, "L"), (e: Error) => e.message === NOT_LIST_MANAGER);
    assert.equal(calls.length, 0);
  });
  await check("server check: a list I cannot read is refused", async () => {
    const { db } = fakeDb(null, {}, { manager: true });
    await assert.rejects(() => requireListManager(db, "L"));
  });
  await check("the refusal reads as 'not allowed' in runIntentAction", () => {
    assert.match(NOT_LIST_MANAGER, /permission denied/);
  });

  // --- the core against a fake database ------------------------------------------
  await check("sharing: a list I cannot read → no access, no function called", async () => {
    const { db, calls } = fakeDb(null, {});
    assert.deepEqual(await getListSharing(db, "L"), NO_ACCESS);
    assert.equal(calls.length, 0);
  });
  await check("sharing: removed member (member_not_allowed) → no access", async () => {
    const { db } = fakeDb("org", { get_org_member_names: { data: null, error: { message: "member_not_allowed" } } });
    assert.equal((await getListSharing(db, "L")).hasAccess, false);
  });
  await check("sharing: the function missing → 'not available' (today's menu)", async () => {
    const { db } = fakeDb("org", {
      get_org_member_names: { data: null, error: { message: "Could not find the function", code: "PGRST202" } },
    });
    assert.deepEqual(await getListSharing(db, "L"), SHARING_MISSING);
  });
  await check("sharing: any other failure → throws (the short menu)", async () => {
    const { db } = fakeDb("org", { get_org_member_names: { data: null, error: { message: "fetch failed" } } });
    await assert.rejects(() => getListSharing(db, "L"));
  });
  const rows = [
    { user_id: "a", display_name: "Dana", is_manager: true, is_self: false },
    { user_id: "b", display_name: null, is_manager: false, is_self: true },
  ];
  await check("sharing: plain member → access, count, not a manager, no member list", async () => {
    const { db, calls } = fakeDb("org-1", { get_org_member_names: { data: rows, error: null } });
    assert.deepEqual(await getListSharing(db, "L"), {
      hasAccess: true,
      canManage: false,
      canShare: true,
      memberCount: 2,
      members: [],
      available: true,
    });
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
  await check("sharing: an org that is not a shopping_list → cannot share", async () => {
    const { db } = fakeDb("org-1", { get_org_member_names: { data: rows, error: null } }, { kind: "general" });
    assert.equal((await getListSharing(db, "L")).canShare, false);
  });
  await check("create: the org comes from the list; the code comes back", async () => {
    const { db, calls } = fakeDb("org-9", { create_invite_link: { data: "CODE", error: null } });
    assert.deepEqual(await createListInvite(db, "list-9"), { code: "CODE" });
    assert.deepEqual(calls[0], ["create_invite_link", { p_org_id: "org-9", p_tool_key: "shopping", p_target_id: "list-9" }]);
  });
  await check("create: 'too many' is a refusal, other errors throw", async () => {
    const tooMany = fakeDb("o", { create_invite_link: { data: null, error: { message: "invite_too_many_open_links" } } });
    assert.deepEqual(await createListInvite(tooMany.db, "l"), { error: "tooMany" });
    const odd = fakeDb("o", { create_invite_link: { data: null, error: { message: "invite_org_wrong_kind" } } });
    await assert.rejects(() => createListInvite(odd.db, "l"));
  });
  await check("open links → ids and ISO times, no code", async () => {
    const { db } = fakeDb("o", {
      list_open_invite_links: {
        data: [{ id: "link-1", expires_at: new Date("2026-12-20T10:00:00Z"), created_at: "2026-12-13T10:00:00Z" }],
        error: null,
      },
    });
    const links = await listOpenInvites(db, "l");
    assert.deepEqual(links, [{ id: "link-1", expiresAt: "2026-12-20T10:00:00.000Z", createdAt: "2026-12-13T10:00:00Z" }]);
    assert.ok(!("code" in links[0]!));
  });
  await check("remove: a manager is a refusal", async () => {
    const { db } = fakeDb("o", { remove_org_member: { data: null, error: { message: "member_remove_manager" } } });
    assert.deepEqual(await removeListMember(db, "l", "u"), { error: "manager" });
  });
  await check("leave: calls leave_list_org for the list's org; refusals come back", async () => {
    const ok = fakeDb("org-5", { leave_list_org: { data: null, error: null } });
    assert.deepEqual(await leaveList(ok.db, "l"), { left: true });
    assert.deepEqual(ok.calls[0], ["leave_list_org", { p_org_id: "org-5" }]);
    const mgr = fakeDb("org-5", { leave_list_org: { data: null, error: { message: "leave_manager" } } });
    assert.deepEqual(await leaveList(mgr.db, "l"), { error: "manager" });
    const gone = fakeDb(null, {});
    assert.deepEqual(await leaveList(gone.db, "l"), { error: "notMember" });
  });

  // --- texts ----------------------------------------------------------------------
  await check("every text exists in Hebrew and English", () => {
    assert.deepEqual(Object.keys(he).filter((k) => !(k in en)), []);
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
