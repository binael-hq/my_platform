/**
 * Verification harness — invite links core (migrations 20261211000001 and
 * 20261211000002, ARCHITECTURE.md #52). SQL only: needs a Postgres with the
 * Supabase roles and `auth` schema, every migration applied from zero.
 * `scripts/local-pg/run.sh` builds exactly that in a throwaway Docker container,
 * runs this file, and deletes the container.
 *
 * Every "as a user" step runs the way PostgREST runs an API call: its own
 * transaction, `set local role authenticated` (or `anon`), and the user's JWT
 * claims, so auth.uid() is that user. Fixtures are written by the connecting
 * role (the tables' owner).
 *
 * Env: SUPABASE_DB_URL. Refuses any non-local host (db-guard), because it WRITES.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";

import { ESCAPE_HATCH_VAR, LOCAL_DB_URL, evaluateTargets } from "./db-guard";

const DB_URL = process.env.SUPABASE_DB_URL ?? LOCAL_DB_URL;

const verdict = evaluateTargets(
  [{ variable: "SUPABASE_DB_URL", value: DB_URL }],
  process.env[ESCAPE_HATCH_VAR],
);
if (!verdict.allowed) {
  console.error(`\n✗ REFUSING TO RUN verify-invite-links-sql.ts — it WRITES.\n  ${verdict.reason}\n`);
  process.exit(1);
}

const PREFIX = "InviteLinksSql Test";
const EMAIL_DOMAIN = "@invitelinks.test";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
}

type Row = Record<string, unknown>;
interface AsResult {
  rows: Row[];
  count: number;
  error: { code: string; message: string } | null;
}
type DbRole = "authenticated" | "anon" | "service_role";

async function actAs(pg: Client, role: DbRole, userId: string | null): Promise<void> {
  await pg.query(`set local role ${role}`);
  const claims = userId ? { sub: userId, role } : { role };
  await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
  await pg.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
}

/** One statement as a user (or anon), in its own transaction. */
async function as(pg: Client, role: DbRole, userId: string | null, sql: string, params: unknown[] = []): Promise<AsResult> {
  await pg.query("begin");
  try {
    await actAs(pg, role, userId);
    const res = await pg.query(sql, params);
    await pg.query("commit");
    return { rows: res.rows as Row[], count: res.rowCount ?? 0, error: null };
  } catch (err) {
    await pg.query("rollback");
    const e = err as { code?: string; message?: string };
    return { rows: [], count: 0, error: { code: e.code ?? "", message: e.message ?? String(err) } };
  }
}
const asUser = (pg: Client, userId: string, sql: string, params: unknown[] = []) =>
  as(pg, "authenticated", userId, sql, params);

async function one<T>(pg: Client, sql: string, params: unknown[] = []): Promise<T> {
  const res = await pg.query(sql, params);
  if (res.rows.length !== 1) throw new Error(`expected one row: ${sql}`);
  return res.rows[0] as T;
}

const emails: string[] = [];
async function makeUser(pg: Client, key: string, displayName: string | null = key): Promise<string> {
  const id = randomUUID();
  const email = `${key}${EMAIL_DOMAIN}`;
  emails.push(email);
  await pg.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
  await pg.query("insert into public.users (id, email, display_name) values ($1, $2, $3)", [id, email, displayName]);
  return id;
}

/** A role write carrying `actingUserId`'s authority (the guard reads auth.uid()). */
async function roleInsertAs(pg: Client, actingUserId: string, membershipId: string, roleId: string, orgId: string): Promise<void> {
  const r = await as(
    pg,
    "service_role",
    actingUserId,
    "insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)",
    [membershipId, roleId, orgId],
  );
  if (r.error) throw new Error(`role insert: ${r.error.message}`);
}

async function addMembership(pg: Client, userId: string, orgId: string): Promise<string> {
  return (await one<{ id: string }>(
    pg,
    "insert into public.memberships (user_id, organization_id) values ($1, $2) returning id",
    [userId, orgId],
  )).id;
}

interface ListOrg {
  org: string;
  list: string | null;
  adminRole: string;
  memberRole: string;
  ownerMembership: string;
}

/** A list's root org as the app builds it: Admin + Member roles, the owner as
 *  Admin, the tool installed for the owner, and one list (unless noTool). */
async function makeListOrg(
  pg: Client,
  ownerId: string,
  name: string,
  opts: { noTool?: boolean; kind?: "general" | "shopping_list" } = {},
): Promise<ListOrg> {
  // A list org is created as kind 'shopping_list' (as shopping.create_list does);
  // pass kind 'general' for an ordinary org.
  const org = (await one<{ id: string }>(pg, "insert into public.organizations (name, kind) values ($1, $2) returning id", [
    `${PREFIX} — ${name}`,
    opts.kind ?? "shopping_list",
  ])).id;
  const adminRole = (await one<{ id: string }>(
    pg,
    "insert into public.roles (organization_id, name, is_admin) values ($1, 'Admin', true) returning id",
    [org],
  )).id;
  const memberRole = (await one<{ id: string }>(
    pg,
    "insert into public.roles (organization_id, name, is_admin) values ($1, 'Member', false) returning id",
    [org],
  )).id;
  const ownerMembership = await addMembership(pg, ownerId, org);
  // First assignment in the org: bootstrap-exempt.
  await pg.query("insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)", [
    ownerMembership,
    adminRole,
    org,
  ]);
  let list: string | null = null;
  if (!opts.noTool) {
    await pg.query(
      "insert into public.app_instances (definition_id, owner_id, org_id) select id, $1, $2 from public.app_definitions where key = 'shopping'",
      [ownerId, org],
    );
    list = (await one<{ id: string }>(
      pg,
      "insert into public.shopping_lists (org_id, owner_id, name) values ($1, $2, $3) returning id",
      [org, ownerId, `${name} list`],
    )).id;
  }
  return { org, list, adminRole, memberRole, ownerMembership };
}

async function addMember(pg: Client, lo: ListOrg, ownerId: string, userId: string, asAdmin = false): Promise<string> {
  const m = await addMembership(pg, userId, lo.org);
  await roleInsertAs(pg, ownerId, m, asAdmin ? lo.adminRole : lo.memberRole, lo.org);
  return m;
}

async function createLink(pg: Client, userId: string, org: string, target: string | null, tool = "shopping"): Promise<AsResult> {
  return asUser(pg, userId, "select public.create_invite_link($1, $2, $3) as code", [org, tool, target]);
}
function codeOf(r: AsResult): string {
  if (r.error) throw new Error(`create_invite_link failed: ${r.error.message}`);
  return r.rows[0]?.code as string;
}
async function join(pg: Client, userId: string, code: string): Promise<AsResult> {
  return asUser(pg, userId, "select * from public.join_invite_link($1)", [code]);
}
async function preview(pg: Client, code: string): Promise<AsResult> {
  return as(pg, "anon", null, "select * from public.get_public_invite($1)", [code]);
}
async function rolesOf(pg: Client, userId: string, org: string): Promise<Array<{ name: string; is_admin: boolean }>> {
  const r = await pg.query(
    `select r.name, r.is_admin from public.membership_roles mr
       join public.memberships m on m.id = mr.membership_id
       join public.roles r on r.id = mr.role_id
      where m.user_id = $1 and m.organization_id = $2`,
    [userId, org],
  );
  return r.rows as Array<{ name: string; is_admin: boolean }>;
}
async function linkRow(pg: Client, code: string): Promise<{ uses: number; used_by: string | null }> {
  return one(pg, "select uses, used_by from public.invite_links where code = $1", [code]);
}
const errIs = (r: AsResult, text: string) => r.error !== null && r.error.message.includes(text);
const fmt = (r: AsResult) => (r.error ? `error=${r.error.message}` : `rows=${JSON.stringify(r.rows)}`);

async function cleanup(pg: Client): Promise<void> {
  await pg.query("delete from public.ai_log where intent like 'invitetest.%'");
  // Children first: parent_id is ON DELETE RESTRICT.
  await pg.query("delete from public.organizations where name like $1 and parent_id is not null", [`${PREFIX}%`]);
  await pg.query("delete from public.organizations where name like $1", [`${PREFIX}%`]);
  await pg.query("delete from public.users where email like $1", [`%${EMAIL_DOMAIN}`]);
  await pg.query("delete from auth.users where email like $1", [`%${EMAIL_DOMAIN}`]);
}

async function main(): Promise<void> {
  const pg = new Client({ connectionString: DB_URL });
  const pg2 = new Client({ connectionString: DB_URL });
  await pg.connect();
  await pg2.connect();

  try {
    await cleanup(pg);

    // --- Fixtures ------------------------------------------------------------
    const owner = await makeUser(pg, "owner", "Dana Owner");
    const coAdmin = await makeUser(pg, "coadmin", "Co Admin");
    const exAdmin = await makeUser(pg, "exadmin", "Ex Admin");
    const plain = await makeUser(pg, "plain", "Plain Member");
    const otherMgr = await makeUser(pg, "othermgr", "Other Manager");
    const joiner1 = await makeUser(pg, "joiner1", "Joiner One");
    const joiner2 = await makeUser(pg, "joiner2", "Joiner Two");
    const racerA = await makeUser(pg, "racera", "Racer A");
    const racerB = await makeUser(pg, "racerb", "Racer B");
    const stranger = await makeUser(pg, "stranger", "Stranger");
    const noName = await makeUser(pg, "noname", null);

    const L = await makeListOrg(pg, owner, "L");          // the main list org
    const B = await makeListOrg(pg, otherMgr, "B");       // someone else's list
    const X = await makeListOrg(pg, owner, "X");          // owner's OTHER org
    const N = await makeListOrg(pg, owner, "N", { noTool: true }); // tool not installed
    await addMember(pg, L, owner, coAdmin, true);
    await addMember(pg, L, owner, exAdmin, true);
    await addMember(pg, L, owner, plain);
    const listL = L.list as string;

    console.log(`Seeded "${PREFIX}": list orgs L, B, X, N and their people.`);

    // --- [1] Who may create a link -------------------------------------------
    console.log("\n[1] Creating links");
    const c1 = await createLink(pg, plain, L.org, listL);
    check("plain member cannot create a link", errIs(c1, "invite_not_allowed"), fmt(c1));
    const c2 = await createLink(pg, otherMgr, L.org, listL);
    check("manager of B cannot create a link for L", errIs(c2, "invite_not_allowed"), fmt(c2));
    const c2b = await createLink(pg, otherMgr, B.org, listL);
    check("manager of B cannot point a B link at L's list", errIs(c2b, "invite_bad_target"), fmt(c2b));
    const c3 = await createLink(pg, owner, N.org, null);
    check("no link for a tool not installed in the org", errIs(c3, "invite_tool_not_installed"), fmt(c3));
    const c3b = await asUser(pg, owner, "select public.create_invite_link($1, 'shopping', $2, 'guest')", [L.org, listL]);
    check("mode 'guest' is refused for now", errIs(c3b, "invite_mode_not_supported"), fmt(c3b));
    // Install `tasks` in L first, so the refusal below can only come from the
    // allow-list (invite_target_ok), not from "tool not installed".
    await pg.query(
      "insert into public.app_instances (definition_id, owner_id, org_id) select id, $1, $2 from public.app_definitions where key = 'tasks'",
      [owner, L.org],
    );
    const tasksInL = await pg.query(
      "select 1 from public.app_instances ai join public.app_definitions d on d.id = ai.definition_id where ai.org_id = $1 and d.key = 'tasks'",
      [L.org],
    );
    check("(setup) the tasks tool is installed in L", tasksInL.rows.length === 1);
    const c3c = await createLink(pg, owner, L.org, listL, "tasks");
    check("a tool outside the allow-list is refused (installed, still refused)", errIs(c3c, "invite_bad_target"), fmt(c3c));
    const c4 = await createLink(pg, owner, L.org, listL);
    const code1 = codeOf(c4);
    check("manager creates a link: 32 random chars", /^[A-Za-z0-9_-]{32}$/.test(code1), code1.length.toString());
    const c4b = codeOf(await createLink(pg, owner, L.org, listL));
    check("two links never share a code", c4b !== code1);
    await asUser(pg, owner, "select public.revoke_invite_link($1)", [c4b]);

    // --- [1b] Only a standalone org (root, no children) ----------------------
    console.log("\n[1b] Only a standalone org: no parent, no children");
    const biz = await makeListOrg(pg, owner, "Restaurant", { noTool: true });
    const inBiz = await makeListOrg(pg, owner, "List inside restaurant");
    await pg.query("update public.organizations set parent_id = $1 where id = $2", [biz.org, inBiz.org]);
    const sb1 = await createLink(pg, owner, inBiz.org, inBiz.list);
    check("no link for a list org that has a parent (inside a business)", errIs(sb1, "invite_org_not_standalone"), fmt(sb1));
    const bizList = await makeListOrg(pg, owner, "Restaurant 2");
    const branch = await makeListOrg(pg, owner, "Branch", { noTool: true });
    await pg.query("update public.organizations set parent_id = $1 where id = $2", [bizList.org, branch.org]);
    const sb2 = await createLink(pg, owner, bizList.org, bizList.list);
    check("no link for an org that has orgs under it", errIs(sb2, "invite_org_not_standalone"), fmt(sb2));
    const later = await makeListOrg(pg, owner, "Later parent");
    const laterCode = codeOf(await createLink(pg, owner, later.org, later.list));
    const laterChild = await makeListOrg(pg, owner, "Later child", { noTool: true });
    await pg.query("update public.organizations set parent_id = $1 where id = $2", [later.org, laterChild.org]);
    const sb3 = await join(pg, joiner2, laterCode);
    check("an org that gained a child after the link was made: join refused", errIs(sb3, "invite_invalid"), fmt(sb3));
    check("…and previews as invalid", (await preview(pg, laterCode)).rows[0]?.is_valid === false);

    // --- [1c] Tool uninstalled after the link was made ------------------------
    console.log("\n[1c] Tool uninstalled after the link was made");
    const T = await makeListOrg(pg, owner, "T");
    const tCode = codeOf(await createLink(pg, owner, T.org, T.list));
    await pg.query("delete from public.app_instances where org_id = $1", [T.org]);
    const tj = await join(pg, joiner2, tCode);
    check("join refused once the tool is no longer installed", errIs(tj, "invite_invalid"), fmt(tj));
    check("…and previews as invalid", (await preview(pg, tCode)).rows[0]?.is_valid === false);

    // --- [1d] Only an org CREATED as a list (organizations.kind) -------------
    console.log("\n[1d] Only an org created as kind 'shopping_list'");
    // The reviewer's case: a restaurant with no branches (standalone), its
    // manager installs shopping and adds a list. Kind 'general' → no link.
    const resto = await makeListOrg(pg, owner, "Lonely restaurant", { kind: "general" });
    const rStandalone = await one<{ ok: boolean }>(pg, "select private.invite_org_is_standalone($1) as ok", [resto.org]);
    const rHasList = await pg.query("select 1 from public.shopping_lists where org_id = $1", [resto.org]);
    const rHasTool = await pg.query(
      "select 1 from public.app_instances ai join public.app_definitions d on d.id = ai.definition_id where ai.org_id = $1 and d.key = 'shopping'",
      [resto.org],
    );
    check("(setup) the restaurant is standalone, has a list and the shopping tool", rStandalone.ok && rHasList.rows.length === 1 && rHasTool.rows.length === 1);
    const rLink = await createLink(pg, owner, resto.org, resto.list);
    check("a 'general' org gets NO link, even standalone with a list and the tool", errIs(rLink, "invite_org_wrong_kind"), fmt(rLink));

    const kindOf = async (org: string) => (await one<{ kind: string }>(pg, "select kind from public.organizations where id = $1", [org])).kind;
    const kUser = await asUser(pg, owner, "update public.organizations set kind = 'shopping_list' where id = $1", [resto.org]);
    check(
      "the org's own admin cannot change its kind (API path)",
      (kUser.error !== null || kUser.count === 0) && (await kindOf(resto.org)) === "general",
      fmt(kUser),
    );
    const kService = await as(pg, "service_role", owner, "update public.organizations set kind = 'shopping_list' where id = $1", [resto.org]);
    check(
      "the service key cannot change a kind",
      errIs(kService, "organization_kind_immutable") && (await kindOf(resto.org)) === "general",
      fmt(kService),
    );
    let ownerErr = "";
    try {
      await pg.query("update public.organizations set kind = 'shopping_list' where id = $1", [resto.org]);
    } catch (e) {
      ownerErr = e instanceof Error ? e.message : String(e);
    }
    check("not even the table's owner (the migration role)", ownerErr.includes("organization_kind_immutable") && (await kindOf(resto.org)) === "general", ownerErr);
    const kBack = await as(pg, "service_role", owner, "update public.organizations set kind = 'general' where id = $1", [L.org]);
    check("a list org cannot be turned into 'general' either", errIs(kBack, "organization_kind_immutable") && (await kindOf(L.org)) === "shopping_list", fmt(kBack));
    const kName = await as(pg, "service_role", owner, "update public.organizations set name = name where id = $1", [resto.org]);
    check("(control) other org updates still work", kName.error === null && kName.count === 1, fmt(kName));
    const plainOrg = await one<{ kind: string }>(pg, "insert into public.organizations (name) values ($1) returning kind", [`${PREFIX} — default kind`]);
    check("an org created without a kind is 'general'", plainOrg.kind === "general");

    // --- [2] Nobody reads the table ------------------------------------------
    console.log("\n[2] The table is closed");
    for (const [who, role, uid] of [
      ["anon", "anon", null],
      ["plain member", "authenticated", plain],
      ["the manager who made it", "authenticated", owner],
      ["a stranger", "authenticated", stranger],
    ] as Array<[string, DbRole, string | null]>) {
      const s = await as(pg, role, uid, "select * from public.invite_links");
      check(`${who}: SELECT on invite_links is denied`, s.error?.code === "42501", fmt(s));
    }
    const ins = await asUser(pg, owner, "insert into public.invite_links (org_id, definition_id, created_by) select $1, id, $2 from public.app_definitions where key='shopping'", [L.org, owner]);
    check("manager: direct INSERT into invite_links is denied", ins.error?.code === "42501", fmt(ins));
    const upd = await asUser(pg, owner, "update public.invite_links set uses = 0");
    check("manager: direct UPDATE of invite_links is denied", upd.error?.code === "42501", fmt(upd));

    // --- [3] Public preview --------------------------------------------------
    console.log("\n[3] Public preview (anon)");
    const p1 = await preview(pg, code1);
    const row = p1.rows[0] ?? {};
    check(
      "preview: list name, inviter display name, valid",
      row.list_name === "L list" && row.inviter_name === "Dana Owner" && row.is_valid === true,
      fmt(p1),
    );
    check("preview returns ONLY list_name, inviter_name, is_valid", JSON.stringify(Object.keys(row).sort()) === '["inviter_name","is_valid","list_name"]');
    const p1text = JSON.stringify(p1.rows);
    check(
      "preview holds no id, no email, no item content",
      !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(p1text) && !p1text.includes("@") && !p1text.includes(L.org),
      p1text,
    );
    const p2 = await preview(pg, "A".repeat(32));
    check("unknown code: nothing but is_valid=false", JSON.stringify(p2.rows) === '[{"list_name":null,"inviter_name":null,"is_valid":false}]', fmt(p2));
    const noNameOrg = await makeListOrg(pg, noName, "NoName");
    const nnCode = codeOf(await createLink(pg, noName, noNameOrg.org, noNameOrg.list));
    const p3 = await preview(pg, nnCode);
    check("inviter without a display name: null, never the email", p3.rows[0]?.inviter_name === null && !JSON.stringify(p3.rows).includes("@"), fmt(p3));

    // --- [4] Join ------------------------------------------------------------
    console.log("\n[4] Joining");
    const anonJoin = await as(pg, "anon", null, "select * from public.join_invite_link($1)", [code1]);
    check("anon cannot join (must be signed in)", anonJoin.error !== null, fmt(anonJoin));
    const listBefore = await asUser(pg, joiner1, "select id from public.shopping_lists where id = $1", [listL]);
    check("before joining, joiner1 sees no list", listBefore.count === 0, fmt(listBefore));
    const j1 = await join(pg, joiner1, code1);
    check(
      "joiner1 joins: returns the org, the list and the tool",
      j1.rows[0]?.org_id === L.org && j1.rows[0]?.target_id === listL && j1.rows[0]?.tool_key === "shopping",
      fmt(j1),
    );
    const r1 = await rolesOf(pg, joiner1, L.org);
    check("joiner1 holds exactly one role: Member", r1.length === 1 && r1[0]?.name === "Member" && !r1[0]?.is_admin, JSON.stringify(r1));
    const inst = await pg.query(
      "select 1 from public.app_instances ai join public.app_definitions d on d.id = ai.definition_id where ai.owner_id = $1 and ai.org_id = $2 and d.key = 'shopping'",
      [joiner1, L.org],
    );
    check("the shopping tool is installed for joiner1", inst.rows.length === 1);
    const lk = await linkRow(pg, code1);
    check("the link is marked used by joiner1", lk.uses === 1 && lk.used_by === joiner1, JSON.stringify(lk));
    const listAfter = await asUser(pg, joiner1, "select id from public.shopping_lists where id = $1", [listL]);
    check("joiner1 now sees the list", listAfter.count === 1, fmt(listAfter));
    const p4 = await preview(pg, code1);
    check("a used link previews as invalid", p4.rows[0]?.is_valid === false, fmt(p4));

    // --- [5] Rejected codes --------------------------------------------------
    console.log("\n[5] Rejected codes");
    const used = await join(pg, joiner2, code1);
    check("a used code is refused", errIs(used, "invite_used"), fmt(used));

    const expCode = codeOf(await createLink(pg, owner, L.org, listL));
    await pg.query("update public.invite_links set expires_at = now() - interval '1 minute' where code = $1", [expCode]);
    const exp = await join(pg, joiner2, expCode);
    check("an expired code is refused", errIs(exp, "invite_expired"), fmt(exp));
    check("an expired code previews as invalid", (await preview(pg, expCode)).rows[0]?.is_valid === false);

    const revCode = codeOf(await createLink(pg, owner, L.org, listL));
    const revPlain = await asUser(pg, plain, "select public.revoke_invite_link($1)", [revCode]);
    check("a plain member cannot revoke", errIs(revPlain, "invite_not_allowed"), fmt(revPlain));
    const revOther = await asUser(pg, otherMgr, "select public.revoke_invite_link($1)", [revCode]);
    check("another org's manager cannot revoke", errIs(revOther, "invite_not_allowed"), fmt(revOther));
    const revOk = await asUser(pg, owner, "select public.revoke_invite_link($1)", [revCode]);
    check("the manager revokes", revOk.error === null, fmt(revOk));
    const rev = await join(pg, joiner2, revCode);
    check("a revoked code is refused", errIs(rev, "invite_revoked"), fmt(rev));

    const coCode = codeOf(await createLink(pg, coAdmin, L.org, listL));
    await pg.query("update public.memberships set deleted_at = now() where user_id = $1 and organization_id = $2", [coAdmin, L.org]);
    const co = await join(pg, joiner2, coCode);
    check("a code from an inviter who left / was removed is refused", errIs(co, "invite_inviter_lost_access"), fmt(co));
    check("…and previews as invalid", (await preview(pg, coCode)).rows[0]?.is_valid === false);

    const D = await makeListOrg(pg, owner, "D");
    const delCode = codeOf(await createLink(pg, owner, D.org, D.list));
    await pg.query("delete from public.shopping_lists where id = $1", [D.list]);
    const del = await join(pg, joiner2, delCode);
    check("a code of a deleted list is refused", errIs(del, "invite_invalid"), fmt(del));
    check("…and previews as invalid", (await preview(pg, delCode)).rows[0]?.is_valid === false);

    const H = await makeListOrg(pg, owner, "H");
    const hidCode = codeOf(await createLink(pg, owner, H.org, H.list));
    await pg.query("update public.organizations set deleted_at = now() where id = $1", [H.org]);
    const hid = await join(pg, joiner2, hidCode);
    check("a code of a deleted (soft) org is refused", errIs(hid, "invite_invalid"), fmt(hid));

    const r2 = await pg.query("select 1 from public.memberships where user_id = $1", [joiner2]);
    check("after all those refusals joiner2 has no membership anywhere", r2.rows.length === 0);

    // --- [6] Already a member ------------------------------------------------
    console.log("\n[6] Already a member");
    const againCode = codeOf(await createLink(pg, owner, L.org, listL));
    const again = await join(pg, joiner1, againCode);
    check("an active member opening a link: success", again.error === null && again.rows[0]?.org_id === L.org, fmt(again));
    check("…and the link is NOT used up", (await linkRow(pg, againCode)).uses === 0);

    // --- [7] Two at once -----------------------------------------------------
    console.log("\n[7] Two people, one link, same moment");
    const raceCode = codeOf(await createLink(pg, owner, L.org, listL));
    const [ra, rb] = await Promise.all([join(pg, racerA, raceCode), join(pg2, racerB, raceCode)]);
    const wins = [ra, rb].filter((r) => r.error === null).length;
    const losses = [ra, rb].filter((r) => errIs(r, "invite_used")).length;
    check("exactly one gets in, the other gets 'used'", wins === 1 && losses === 1, `${fmt(ra)} | ${fmt(rb)}`);
    const raceMembers = await pg.query(
      "select user_id from public.memberships where organization_id = $1 and user_id = any($2) and deleted_at is null",
      [L.org, [racerA, racerB]],
    );
    check("exactly one new membership exists", raceMembers.rows.length === 1);
    check("the link shows one use", (await linkRow(pg, raceCode)).uses === 1);

    // --- [8] Former admin comes back ----------------------------------------
    console.log("\n[8] A former admin who left and comes back by link");
    await pg.query("update public.memberships set deleted_at = now() where user_id = $1 and organization_id = $2", [exAdmin, L.org]);
    const exCode = codeOf(await createLink(pg, owner, L.org, listL));
    const ex = await join(pg, exAdmin, exCode);
    check("the former admin joins", ex.error === null, fmt(ex));
    const exRoles = await rolesOf(pg, exAdmin, L.org);
    check("…holding ONLY Member (Admin wiped)", exRoles.length === 1 && exRoles[0]?.name === "Member", JSON.stringify(exRoles));
    const exPerm = await one<{ ok: boolean }>(pg, "select private.user_has_permission($1, $2, 'members.manage') as ok", [exAdmin, L.org]);
    check("…and no members.manage", exPerm.ok === false);
    const exCreate = await createLink(pg, exAdmin, L.org, listL);
    check("…so they cannot create links", errIs(exCreate, "invite_not_allowed"), fmt(exCreate));

    // --- [8b] The LAST admin left and comes back ----------------------------
    console.log("\n[8b] The org's last admin left and comes back by link");
    const lastAdmin = await makeUser(pg, "lastadmin", "Last Admin");
    const helper = await makeUser(pg, "helper", "Helper");
    const Q = await makeListOrg(pg, lastAdmin, "Q");
    const helperRole = (await one<{ id: string }>(
      pg,
      "insert into public.roles (organization_id, name, is_admin) values ($1, 'Helper', false) returning id",
      [Q.org],
    )).id;
    await pg.query("insert into public.role_permissions (role_id, permission_id) select $1, id from public.permissions where key = 'members.manage'", [helperRole]);
    const helperM = await addMembership(pg, helper, Q.org);
    await roleInsertAs(pg, lastAdmin, helperM, helperRole, Q.org);
    await pg.query("update public.memberships set deleted_at = now() where user_id = $1 and organization_id = $2", [lastAdmin, Q.org]);
    const qCode = codeOf(await createLink(pg, helper, Q.org, Q.list));
    const qj = await join(pg, lastAdmin, qCode);
    check("a clear, named refusal (not a technical error)", errIs(qj, "invite_returning_last_admin"), fmt(qj));
    const qm = await one<{ deleted: boolean }>(pg, "select deleted_at is not null as deleted from public.memberships where user_id = $1 and organization_id = $2", [lastAdmin, Q.org]);
    const qRoles = await rolesOf(pg, lastAdmin, Q.org);
    check(
      "…and nothing was saved (still left, still Admin, link unused)",
      qm.deleted && qRoles.length === 1 && qRoles[0]?.is_admin === true && (await linkRow(pg, qCode)).uses === 0,
      JSON.stringify({ qm, qRoles }),
    );

    // --- [9] The guard exception cannot be used by a user --------------------
    console.log("\n[9] The role guard exception");
    // A user with a membership in L but no role (not the join path).
    const bare = await addMembership(pg, stranger, L.org);
    const g1 = await asUser(pg, stranger, "insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)", [bare, L.memberRole, L.org]);
    check("a role-less member cannot give themselves Member (API path)", g1.error !== null, fmt(g1));
    const g2 = await as(pg, "service_role", stranger, "insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)", [bare, L.memberRole, L.org]);
    check("…not even past RLS (the guard itself refuses)", errIs(g2, "Not allowed to assign"), fmt(g2));
    const g3 = await asUser(pg, stranger, "insert into private.invite_role_tickets values (txid_current(), $1, $2, $3, $4)", [stranger, bare, L.memberRole, L.org]);
    check("a user cannot write a ticket", g3.error?.code === "42501", fmt(g3));
    const g3s = await as(pg, "service_role", stranger, "insert into private.invite_role_tickets values (txid_current(), $1, $2, $3, $4)", [stranger, bare, L.memberRole, L.org]);
    check("…not even with the service role", g3s.error?.code === "42501", fmt(g3s));
    // The call above is stopped at the schema door. Check the table's OWN grants
    // too, so a future "grant usage on schema private" could not open it.
    for (const r of ["service_role", "authenticated", "anon"]) {
      const priv = await one<{ any: boolean }>(
        pg,
        "select has_table_privilege($1, 'private.invite_role_tickets', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') as any",
        [r],
      );
      check(`${r}: no privilege at all on the tickets table itself`, priv.any === false);
    }
    const g3r = await asUser(pg, stranger, "select * from private.invite_role_tickets");
    check("a user cannot read tickets", g3r.error?.code === "42501", fmt(g3r));
    const g4 = await asUser(pg, stranger, "select private.consume_invite_role_ticket($1, $2, $3)", [bare, L.memberRole, L.org]);
    check("a user cannot call the ticket check directly", g4.error?.code === "42501", fmt(g4));
    const g4b = await asUser(pg, stranger, "select private.user_has_permission($1, $2, 'members.manage')", [owner, L.org]);
    check("a user cannot call private.user_has_permission", g4b.error?.code === "42501", fmt(g4b));

    // Ticket forged by the database owner (simulates a bug): Admin is still refused.
    async function withTicket(roleId: string, insertRole: string, ticketUser = stranger, membership = bare): Promise<AsResult> {
      await pg.query("begin");
      try {
        await pg.query("insert into private.invite_role_tickets values (txid_current(), $1, $2, $3, $4)", [ticketUser, membership, roleId, L.org]);
        await actAs(pg, "service_role", stranger);
        await pg.query("insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)", [membership, insertRole, L.org]);
        await pg.query("rollback");
        return { rows: [], count: 1, error: null };
      } catch (err) {
        await pg.query("rollback");
        const e = err as { code?: string; message?: string };
        return { rows: [], count: 0, error: { code: e.code ?? "", message: e.message ?? "" } };
      }
    }
    const g5 = await withTicket(L.adminRole, L.adminRole);
    check("even with a ticket, the exception never gives Admin", errIs(g5, "Not allowed to assign"), fmt(g5));
    const g6 = await withTicket(L.memberRole, L.adminRole);
    check("a Member ticket does not open an Admin insert", errIs(g6, "Not allowed to assign"), fmt(g6));
    const g7 = await withTicket(L.memberRole, L.memberRole, owner);
    check("a ticket made out to someone else does not work", errIs(g7, "Not allowed to assign"), fmt(g7));
    const g8 = await withTicket(L.memberRole, L.memberRole);
    check("(control) a correct same-transaction ticket does pass — the door exists, rolled back", g8.error === null, fmt(g8));
    // A ticket from an earlier, committed transaction is worthless.
    await pg.query("insert into private.invite_role_tickets values (txid_current(), $1, $2, $3, $4)", [stranger, bare, L.memberRole, L.org]);
    const g9 = await as(pg, "service_role", stranger, "insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)", [bare, L.memberRole, L.org]);
    check("a ticket from another transaction does not work", errIs(g9, "Not allowed to assign"), fmt(g9));
    await pg.query("delete from private.invite_role_tickets");
    // A Member role that carries a permission is never handed out.
    const P = await makeListOrg(pg, owner, "P");
    await pg.query("insert into public.role_permissions (role_id, permission_id) select $1, id from public.permissions where key = 'members.manage'", [P.memberRole]);
    const pCode = codeOf(await createLink(pg, owner, P.org, P.list));
    const pj = await join(pg, joiner2, pCode);
    check("join refuses when 'Member' carries a permission", errIs(pj, "invite_no_member_role"), fmt(pj));
    const pm = await pg.query("select 1 from public.memberships where user_id = $1 and organization_id = $2", [joiner2, P.org]);
    check("…and nothing was saved", pm.rows.length === 0 && (await linkRow(pg, pCode)).uses === 0);
    const tickets = await pg.query("select count(*)::int as n from private.invite_role_tickets");
    check("no ticket is ever left behind", (tickets.rows[0] as { n: number }).n === 0);

    // --- [10] No access to the inviter's other orgs --------------------------
    console.log("\n[10] Joining L gives nothing in the inviter's other org X");
    const xOrg = await asUser(pg, joiner1, "select id from public.organizations where id = $1", [X.org]);
    const xList = await asUser(pg, joiner1, "select id from public.shopping_lists where org_id = $1", [X.org]);
    const xMem = await asUser(pg, joiner1, "select id from public.memberships where organization_id = $1", [X.org]);
    check("joiner1 sees nothing of X", xOrg.count === 0 && xList.count === 0 && xMem.count === 0, `${xOrg.count}/${xList.count}/${xMem.count}`);
    const xLink = await createLink(pg, joiner1, X.org, X.list);
    check("joiner1 cannot create links anywhere", errIs(xLink, "invite_not_allowed"), fmt(xLink));
    const allOrgs = await pg.query("select organization_id from public.memberships where user_id = $1", [joiner1]);
    check("joiner1 has exactly one membership (L)", allOrgs.rows.length === 1);

    // --- [11] Open-link cap --------------------------------------------------
    console.log("\n[11] At most 10 open links per org");
    const C = await makeListOrg(pg, owner, "C");
    const cap: string[] = [];
    for (let i = 0; i < 10; i++) cap.push(codeOf(await createLink(pg, owner, C.org, C.list)));
    const eleventh = await createLink(pg, owner, C.org, C.list);
    check("the 11th open link is refused", errIs(eleventh, "invite_too_many_open_links"), fmt(eleventh));
    await asUser(pg, owner, "select public.revoke_invite_link($1)", [cap[0]]);
    const afterRevoke = await createLink(pg, owner, C.org, C.list);
    check("after revoking one, a new one is allowed", afterRevoke.error === null, fmt(afterRevoke));
    const bOk = await createLink(pg, otherMgr, B.org, B.list);
    check("another org is not affected by C's cap", bOk.error === null, fmt(bOk));

    // --- [12] Removing a member ----------------------------------------------
    console.log("\n[12] Removing a member");
    const rmPlain = await asUser(pg, plain, "select public.remove_org_member($1, $2)", [L.org, joiner1]);
    check("a plain member cannot remove anyone", errIs(rmPlain, "member_remove_not_allowed"), fmt(rmPlain));
    const rmOther = await asUser(pg, otherMgr, "select public.remove_org_member($1, $2)", [L.org, joiner1]);
    check("another org's manager cannot remove", errIs(rmOther, "member_remove_not_allowed"), fmt(rmOther));
    const coAdmin2 = await makeUser(pg, "coadmin2", "Co Admin 2");
    await addMember(pg, L, owner, coAdmin2, true);
    const rmMgr = await asUser(pg, owner, "select public.remove_org_member($1, $2)", [L.org, coAdmin2]);
    check("a manager (admin) cannot be removed", errIs(rmMgr, "member_remove_manager"), fmt(rmMgr));
    const rmSelf = await asUser(pg, owner, "select public.remove_org_member($1, $2)", [L.org, owner]);
    check("you cannot remove yourself", errIs(rmSelf, "member_remove_self"), fmt(rmSelf));
    const ownerInstCountSql = "select count(*)::int as n from public.app_instances where owner_id = $1 and org_id = $2";
    const ownerInstBefore = (await one<{ n: number }>(pg, ownerInstCountSql, [owner, L.org])).n;
    const rmOk = await asUser(pg, owner, "select public.remove_org_member($1, $2)", [L.org, joiner1]);
    check("the manager removes joiner1", rmOk.error === null, fmt(rmOk));
    const goneList = await asUser(pg, joiner1, "select id from public.shopping_lists where id = $1", [listL]);
    check("…who no longer sees the list", goneList.count === 0, fmt(goneList));
    const goneInst = await pg.query("select 1 from public.app_instances where owner_id = $1 and org_id = $2", [joiner1, L.org]);
    check("…and whose tool install in L is gone", goneInst.rows.length === 0);
    const ownerInstAfter = (await one<{ n: number }>(pg, ownerInstCountSql, [owner, L.org])).n;
    check(
      "…while the manager's installs in L are untouched (same count before and after)",
      ownerInstBefore > 0 && ownerInstAfter === ownerInstBefore,
      `before=${ownerInstBefore}, after=${ownerInstAfter}`,
    );
    const ownerShop = await pg.query(
      "select 1 from public.app_instances ai join public.app_definitions d on d.id = ai.definition_id where ai.owner_id = $1 and ai.org_id = $2 and d.key = 'shopping'",
      [owner, L.org],
    );
    check("…and the manager's shopping install in L is still there", ownerShop.rows.length === 1);

    // --- [13] AI log ---------------------------------------------------------
    console.log("\n[13] Invite codes never stay in the AI log");
    const secret = codeOf(await createLink(pg, owner, L.org, listL));
    await pg.query(
      "insert into public.ai_log (user_id, org_id, intent, input, result) values ($1, $2, 'invitetest.create', $3, $4)",
      [owner, L.org, JSON.stringify({ inviteCode: secret, note: `see /i/${secret}` }), JSON.stringify({ link: `https://x.app/i/${secret}`, nested: { url: `/i/${secret}?a=1` }, invite_code: secret })],
    );
    const logged = await pg.query("select input::text || result::text as t from public.ai_log where intent = 'invitetest.create'");
    const t = (logged.rows[0] as { t: string }).t;
    check("stored log has no code", !t.includes(secret) && t.includes("/i/[redacted]"), t);
    await pg.query("update public.ai_log set result = $1 where intent = 'invitetest.create'", [JSON.stringify({ again: `/i/${secret}` })]);
    const logged2 = await pg.query("select result::text as t from public.ai_log where intent = 'invitetest.create'");
    check("an UPDATE cannot put it back", !(logged2.rows[0] as { t: string }).t.includes(secret));

    async function logAndRead(intent: string, input: unknown, result: unknown): Promise<string> {
      await pg.query("insert into public.ai_log (user_id, org_id, intent, input, result) values ($1, $2, $3, $4, $5)", [
        owner,
        L.org,
        intent,
        JSON.stringify(input),
        JSON.stringify(result),
      ]);
      const r = await pg.query("select input::text || ' ' || result::text as t from public.ai_log where intent = $1", [intent]);
      return (r.rows[0] as { t: string }).t;
    }
    const deep = await logAndRead(
      "invitetest.deep",
      { a: { b: [{ joinCode: secret }, { c: { CODE: secret } }] } },
      { list: [{ x: { invite_code: secret, keep: "ok" } }] },
    );
    check("a field named *code* deep inside is hidden", !deep.includes(secret) && deep.includes('"keep": "ok"'), deep);
    const enc = encodeURIComponent(`https://x.app/i/${secret}`);
    const encLog = await logAndRead("invitetest.encoded", { share: `https://wa.me/?text=${enc}` }, { lower: enc.toLowerCase().replace(secret.toLowerCase(), secret) });
    check("an encoded %2Fi%2F<code> is hidden (upper and lower case)", !encLog.includes(secret) && encLog.includes("[redacted]"), encLog);
    const inner = await logAndRead("invitetest.inner", { msg: { text: [`open /i/${secret} now`] } }, null);
    check("/i/<code> inside an inner string field is hidden", !inner.includes(secret), inner);
    const bareLog = await logAndRead("invitetest.bare", { text: `the code is ${secret}.` }, { list: [secret, `x ${secret}`] });
    check("a bare 32-character code anywhere in text is hidden", !bareLog.includes(secret) && bareLog.includes("[redacted]"), bareLog);
    const keepUuid = await logAndRead("invitetest.uuid", { id: L.org, longer: `${secret}X` }, null);
    check(
      "(control) a dashed uuid and a 33-character run are NOT hidden",
      keepUuid.includes(L.org) && keepUuid.includes(`${secret}X`),
      keepUuid,
    );

    // --- [14] Marking EXISTING list orgs (the migration's backfill) ----------
    console.log("\n[14] Marking existing list orgs: all five conditions, nothing else");
    // Runs the EXACT block between the BACKFILL markers of 20261211000000 on
    // 'general' fixtures, inside a transaction that is rolled back. The kind
    // lock is switched off only inside that transaction (the migration runs the
    // block before the lock exists).
    const migrationSql = readFileSync(
      resolve(__dirname, "../supabase/migrations/20261211000000_organizations_kind.sql"),
      "utf8",
    );
    const block = /-- BACKFILL BEGIN[^\n]*\n([\s\S]*?)-- BACKFILL END/.exec(migrationSql)?.[1];
    check("(setup) the backfill block is found in the migration", typeof block === "string" && block.includes("update public.organizations"));
    const bfOwner = await makeUser(pg, "bfowner", "BF Owner");
    const bfOther = await makeUser(pg, "bfother", "BF Other");
    const sfx = " · abc123";
    const good = await makeListOrg(pg, bfOwner, `Groceries${sfx}`, { kind: "general" });
    const withParent = await makeListOrg(pg, bfOwner, `Child${sfx}`, { kind: "general" });
    await pg.query("update public.organizations set parent_id = $1 where id = $2", [good.org, withParent.org]);
    const good2 = await makeListOrg(pg, bfOwner, `Pharmacy${sfx}`, { kind: "general" });
    const withChild = await makeListOrg(pg, bfOwner, `Has child${sfx}`, { kind: "general" });
    const itsChild = await makeListOrg(pg, bfOwner, "plain child", { kind: "general", noTool: true });
    await pg.query("update public.organizations set parent_id = $1 where id = $2", [withChild.org, itsChild.org]);
    const badName = await makeListOrg(pg, bfOwner, "Pizza place", { kind: "general" });
    const noList = await makeListOrg(pg, bfOwner, `Empty${sfx}`, { kind: "general" });
    await pg.query("delete from public.shopping_lists where org_id = $1", [noList.org]);
    const twoMembers = await makeListOrg(pg, bfOwner, `Shared${sfx}`, { kind: "general" });
    await addMembership(pg, bfOther, twoMembers.org);
    const leftMember = await makeListOrg(pg, bfOwner, `Was shared${sfx}`, { kind: "general" });
    await addMembership(pg, bfOther, leftMember.org);
    await pg.query("update public.memberships set deleted_at = now() where user_id = $1 and organization_id = $2", [bfOther, leftMember.org]);
    const otherTool = await makeListOrg(pg, bfOwner, `Plus tasks${sfx}`, { kind: "general" });
    await pg.query(
      "insert into public.app_instances (definition_id, owner_id, org_id) select id, $1, $2 from public.app_definitions where key = 'tasks'",
      [bfOwner, otherTool.org],
    );
    const noTool = await makeListOrg(pg, bfOwner, `No tool${sfx}`, { kind: "general" });
    await pg.query("delete from public.app_instances where org_id = $1", [noTool.org]);

    const cases: Array<[string, string, string]> = [
      ["all five hold (root, no children)", good2.org, "shopping_list"],
      ["has a parent", withParent.org, "general"],
      ["has an org under it", withChild.org, "general"],
      ["name without the ' · xxxxxx' ending", badName.org, "general"],
      ["no list in it", noList.org, "general"],
      ["two members", twoMembers.org, "general"],
      ["a member who left still counts", leftMember.org, "general"],
      ["another tool installed too", otherTool.org, "general"],
      ["shopping tool not installed", noTool.org, "general"],
    ];
    await pg.query("begin");
    try {
      await pg.query("alter table public.organizations disable trigger organizations_kind_immutable");
      await pg.query(block ?? "select 1");
      for (const [label, org, expected] of cases) {
        const k = (await one<{ kind: string }>(pg, "select kind from public.organizations where id = $1", [org])).kind;
        check(`backfill: ${label} → ${expected}`, k === expected, `kind=${k}`);
      }
      const goodParent = (await one<{ kind: string }>(pg, "select kind from public.organizations where id = $1", [good.org])).kind;
      check("backfill: a parent of another org stays general", goodParent === "general", `kind=${goodParent}`);
    } finally {
      await pg.query("rollback");
    }
    check("(cleanup) the backfill was rolled back", (await kindOf(good2.org)) === "general");
    const lockOn = await one<{ on: string }>(
      pg,
      "select tgenabled as on from pg_trigger where tgname = 'organizations_kind_immutable'",
    );
    check("(cleanup) the kind lock is switched on again", lockOn.on === "O");

    await cleanup(pg);
    console.log("\n(cleaned up test data)\n");
  } finally {
    await pg.end();
    await pg2.end();
  }

  console.log(`RESULT: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err: unknown) => {
  console.error("VERIFY FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
