/**
 * Verification harness — sharing a shopping list (PR 5/5, ARCHITECTURE.md #57)
 * against the REAL database functions (#41 and 20261215000007) on a throwaway
 * local Postgres.
 *
 * It drives the app's own core (tools/shopping/share-core.ts: what the server
 * intents call) with a small client that runs each call the way PostgREST does:
 * its own transaction, `set local role authenticated` and the user's JWT claims.
 * The list's org is read under RLS as that user, exactly as share-logic.ts does.
 *
 * The database has THIS branch's migrations AND #40's
 * (20261215000002: renaming / deleting a list needs members.manage), so it
 * proves a plain member can rename / delete neither through the server check
 * (requireListManager) nor by writing to the table directly.
 *
 * Run (from apps/cortex): pnpm verify:shopping-share
 *   = bash scripts/local-pg-with-pr40.sh ../../apps/cortex/scripts/verify-shopping-share.ts
 *
 * Refuses any non-local database (db-guard), because it WRITES.
 */
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import path from "node:path";

import { ESCAPE_HATCH_VAR, LOCAL_DB_URL, evaluateTargets } from "../../../packages/db/scripts/db-guard";
import {
  NOT_LIST_MANAGER,
  createListInvite,
  getListSharing,
  leaveList,
  listOpenInvites,
  removeListMember,
  requireListManager,
  revokeListInvite,
  type ShareDb,
} from "../src/tools/shopping/share-core";

/** The little of `pg`'s Client used here (the app has no `pg` types). */
interface PgClient {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
}

// `pg` is a dependency of @platform/db, not of the app: load it from there.
const requireFromDb = createRequire(path.resolve(__dirname, "../../../packages/db/package.json"));
const { Client } = requireFromDb("pg") as { Client: new (o: { connectionString: string }) => PgClient };

const DB_URL = process.env.SUPABASE_DB_URL ?? LOCAL_DB_URL;
const verdict = evaluateTargets([{ variable: "SUPABASE_DB_URL", value: DB_URL }], process.env[ESCAPE_HATCH_VAR]);
if (!verdict.allowed) {
  console.error(`\n✗ REFUSING TO RUN verify-shopping-share.ts — it WRITES.\n  ${verdict.reason}\n`);
  process.exit(1);
}

const PREFIX = "ShoppingShare Test";
const EMAIL_DOMAIN = "@shoppingshare.test";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${label}${detail && !ok ? ` — ${detail}` : ""}`);
}

type DbRole = "authenticated" | "anon";

/** One statement as a user (or anon), in its own transaction — like PostgREST. */
async function as(pg: PgClient, role: DbRole, userId: string | null, sql: string, params: unknown[]) {
  await pg.query("begin");
  try {
    await pg.query(`set local role ${role}`);
    const claims = userId ? { sub: userId, role } : { role };
    await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    await pg.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const res = await pg.query(sql, params);
    await pg.query("commit");
    return { data: res.rows as unknown, error: null };
  } catch (err) {
    await pg.query("rollback");
    const e = err as Error & { code?: string };
    return { data: null, error: { message: e.message, code: e.code ?? null } };
  }
}

async function one<T>(pg: PgClient, sql: string, params: unknown[] = []): Promise<T> {
  const res = await pg.query(sql, params);
  if (res.rows.length !== 1) throw new Error(`expected one row: ${sql}`);
  return res.rows[0] as T;
}

async function makeUser(pg: PgClient, key: string, displayName: string): Promise<string> {
  const id = randomUUID();
  const email = `${key}${EMAIL_DOMAIN}`;
  await pg.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
  await pg.query("insert into public.users (id, email, display_name) values ($1, $2, $3)", [id, email, displayName]);
  return id;
}

async function addMembership(pg: PgClient, userId: string, orgId: string): Promise<string> {
  return (await one<{ id: string }>(
    pg,
    "insert into public.memberships (user_id, organization_id) values ($1, $2) returning id",
    [userId, orgId],
  )).id;
}

/** A role write carrying `actingUserId`'s authority (the guard reads auth.uid()). */
async function roleInsertAs(pg: PgClient, actingUserId: string, membershipId: string, roleId: string, orgId: string) {
  await pg.query("begin");
  try {
    await pg.query("set local role service_role");
    await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: actingUserId, role: "service_role" })]);
    await pg.query("select set_config('request.jwt.claim.sub', $1, true)", [actingUserId]);
    await pg.query("insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)", [
      membershipId,
      roleId,
      orgId,
    ]);
    await pg.query("commit");
  } catch (err) {
    await pg.query("rollback");
    throw err;
  }
}

interface ListOrg {
  org: string;
  list: string;
}

/** A list org as shopping.create_list builds it: kind shopping_list, Admin +
 *  Member roles, the owner as Admin, the tool installed, one list. */
async function makeListOrg(pg: PgClient, ownerId: string, name: string, kind = "shopping_list"): Promise<ListOrg> {
  const org = (await one<{ id: string }>(
    pg,
    "insert into public.organizations (name, kind) values ($1, $2) returning id",
    [`${PREFIX} — ${name}`, kind],
  )).id;
  const adminRole = (await one<{ id: string }>(
    pg,
    "insert into public.roles (organization_id, name, is_admin) values ($1, 'Admin', true) returning id",
    [org],
  )).id;
  await pg.query("insert into public.roles (organization_id, name, is_admin) values ($1, 'Member', false)", [org]);
  const m = await addMembership(pg, ownerId, org);
  await pg.query("insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)", [m, adminRole, org]);
  await pg.query(
    "insert into public.app_instances (definition_id, owner_id, org_id) select id, $1, $2 from public.app_definitions where key = 'shopping'",
    [ownerId, org],
  );
  const list = (await one<{ id: string }>(
    pg,
    "insert into public.shopping_lists (org_id, owner_id, name) values ($1, $2, $3) returning id",
    [org, ownerId, `${name} list`],
  )).id;
  return { org, list };
}


/** SQL for each database function the core calls (arguments in order). */
const CALLS: Record<string, { sql: string; scalar: boolean }> = {
  create_invite_link: { sql: "select public.create_invite_link($1, $2, $3) as v", scalar: true },
  list_open_invite_links: { sql: "select * from public.list_open_invite_links($1)", scalar: false },
  get_org_member_names: { sql: "select * from public.get_org_member_names($1)", scalar: false },
  revoke_invite_link_by_id: { sql: "select public.revoke_invite_link_by_id($1) as v", scalar: true },
  remove_org_member: { sql: "select public.remove_org_member($1, $2) as v", scalar: true },
  leave_list_org: { sql: "select public.leave_list_org($1) as v", scalar: true },
};

/** The core's client, backed by Postgres as `userId` — like share-logic.ts.
 *  `calls` swaps the SQL (e.g. to call a function that does not exist). */
function dbAs(pg: PgClient, userId: string, calls = CALLS): ShareDb {
  return {
    async rpc(fn, args) {
      const call = calls[fn];
      if (!call) throw new Error(`unknown function ${fn}`);
      const r = await as(pg, "authenticated", userId, call.sql, Object.values(args));
      if (r.error) return r;
      const rows = r.data as Array<Record<string, unknown>>;
      return { data: call.scalar ? (rows[0]?.v ?? null) : rows, error: null };
    },
    async listOrgId(listId) {
      const r = await as(pg, "authenticated", userId, "select org_id from public.shopping_lists where id = $1", [listId]);
      if (r.error) throw new Error(r.error.message);
      const row = (r.data as Array<{ org_id: string }>)[0];
      return row ? String(row.org_id) : null;
    },
    async orgKind(orgId) {
      const r = await as(pg, "authenticated", userId, "select kind from public.organizations where id = $1", [orgId]);
      if (r.error) throw new Error(r.error.message);
      const row = (r.data as Array<{ kind: string }>)[0];
      return row ? String(row.kind) : null;
    },
    // As @platform/auth's hasPermission reads it (getEffectivePermissions), as
    // the user under RLS: an Admin role, or a role granting members.manage.
    async canManageOrg(orgId) {
      const r = await as(
        pg,
        "authenticated",
        userId,
        `select exists (
           select 1 from public.memberships m
           join public.membership_roles mr on mr.membership_id = m.id
           join public.roles r on r.id = mr.role_id
           where m.user_id = $1 and m.organization_id = $2 and m.deleted_at is null
             and (r.is_admin or exists (
               select 1 from public.role_permissions rp
               join public.permissions p on p.id = rp.permission_id
               where rp.role_id = r.id and p.key = 'members.manage'))
         ) as ok`,
        [userId, orgId],
      );
      if (r.error) throw new Error(r.error.message);
      return Boolean((r.data as Array<{ ok: boolean }>)[0]?.ok);
    },
  };
}

/** A direct write to the list as `userId` (no server in between): rows hit. */
async function directWrite(pg: PgClient, userId: string, sql: string, params: unknown[]): Promise<number | string> {
  const r = await as(pg, "authenticated", userId, sql, params);
  return r.error ? r.error.message : (r.data as unknown[]).length;
}

async function canSeeList(pg: PgClient, userId: string, listId: string): Promise<boolean> {
  const r = await as(pg, "authenticated", userId, "select 1 from public.shopping_lists where id = $1", [listId]);
  return !r.error && (r.data as unknown[]).length === 1;
}

async function cleanup(pg: PgClient): Promise<void> {
  await pg.query("delete from public.organizations where name like $1", [`${PREFIX}%`]);
  await pg.query("delete from public.users where email like $1", [`%${EMAIL_DOMAIN}`]);
  await pg.query("delete from auth.users where email like $1", [`%${EMAIL_DOMAIN}`]);
}

async function threw(fn: () => Promise<unknown>): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
}

async function main(): Promise<void> {
  const pg = new Client({ connectionString: DB_URL });
  await pg.connect();
  try {
    await cleanup(pg);

    // --- [0] #40 is in this database ------------------------------------------------
    console.log("\n[0] #40's policies are applied");
    const pol = await pg.query(
      "select policyname, qual from pg_policies where schemaname = 'public' and tablename = 'shopping_lists' and cmd in ('UPDATE', 'DELETE')",
    );
    check(
      "update + delete on shopping_lists both require members.manage",
      pol.rows.length === 2 && pol.rows.every((r) => String(r.qual).includes("members.manage")),
      JSON.stringify(pol.rows),
    );

    const owner = await makeUser(pg, "owner", "Dana Owner");
    const plain = await makeUser(pg, "plain", "Plain Member");
    const plain2 = await makeUser(pg, "plain2", "Second Member");
    const coAdmin = await makeUser(pg, "coadmin", "Co Admin");
    const stranger = await makeUser(pg, "stranger", "Stranger");
    const L = await makeListOrg(pg, owner, "L");
    const memberRole = (await one<{ id: string }>(pg, "select id from public.roles where organization_id = $1 and name = 'Member'", [L.org])).id;
    const adminRole = (await one<{ id: string }>(pg, "select id from public.roles where organization_id = $1 and name = 'Admin'", [L.org])).id;
    for (const [u, role] of [[plain, memberRole], [plain2, memberRole], [coAdmin, adminRole]] as const) {
      const m = await addMembership(pg, u, L.org);
      await roleInsertAs(pg, owner, m, role, L.org);
    }
    // A second org for the plain members (so the link-joiner in [8] is the one
    // whose ONLY org is the list).
    for (const u of [plain, plain2]) await makeListOrg(pg, u, `own-${u.slice(0, 6)}`);

    // --- [1] A manager makes a link ---------------------------------------------
    console.log("\n[1] A manager invites");
    const ownerDb = dbAs(pg, owner);
    const sOwner = await getListSharing(ownerDb, L.list);
    check("the owner is a manager of the list", sOwner.hasAccess && sOwner.canManage, JSON.stringify(sOwner));
    check("the list can be shared (its org is a shopping_list)", sOwner.canShare && sOwner.memberCount === 4 && sOwner.available, JSON.stringify(sOwner));
    const noFn = { ...CALLS, get_org_member_names: { sql: "select * from public.get_org_member_names_not_here($1)", scalar: false } };
    const sMissing = await getListSharing(dbAs(pg, owner, noFn), L.list);
    check("a sharing function missing in the database → 'not available' (today's menu)", !sMissing.available && sMissing.hasAccess, JSON.stringify(sMissing));
    const broken = { ...CALLS, get_org_member_names: { sql: "select 1/0", scalar: false } };
    check("any other database failure → an error (the short menu)", await threw(() => getListSharing(dbAs(pg, owner, broken), L.list)));
    check(
      "the member list: 4 people, names only, managers marked",
      sOwner.members.length === 4 &&
        !JSON.stringify(sOwner.members).includes("@") &&
        sOwner.members.filter((m) => m.isManager).length === 2 &&
        sOwner.members.filter((m) => m.isSelf).length === 1,
      JSON.stringify(sOwner.members),
    );
    const created = await createListInvite(ownerDb, L.list);
    const code = "code" in created ? created.code : "";
    check("a link is made for the list (org taken from the list)", /^[A-Za-z0-9_-]{32}$/.test(code), JSON.stringify(created));
    const link = await one<{ id: string; org_id: string; target_id: string }>(
      pg,
      "select id, org_id, target_id from public.invite_links where code = $1",
      [code],
    );
    check("…in the list's own org, pointing at the list", link.org_id === L.org && link.target_id === L.list);
    const open = await listOpenInvites(ownerDb, L.list);
    check(
      "'open links' shows it by id, with an expiry about 7 days ahead",
      open.length === 1 && open[0]!.id === link.id && Math.abs(Date.parse(open[0]!.expiresAt) - Date.now() - 7 * 86400e3) < 3600e3,
      JSON.stringify(open),
    );
    const raw = await as(pg, "authenticated", owner, "select * from public.list_open_invite_links($1)", [L.org]);
    check(
      "the open-links function never returns the code",
      !raw.error && !JSON.stringify(raw.data).includes(code) && !Object.keys((raw.data as object[])[0] ?? {}).includes("code"),
      JSON.stringify(raw),
    );

    // --- [2] A plain member cannot ------------------------------------------------
    console.log("\n[2] A plain member cannot manage");
    const plainDb = dbAs(pg, plain);
    const sPlain = await getListSharing(plainDb, L.list);
    check(
      "a plain member: access, not a manager, no member list, the count",
      sPlain.hasAccess && !sPlain.canManage && sPlain.members.length === 0 && sPlain.memberCount === 4,
      JSON.stringify(sPlain),
    );
    const pc = await createListInvite(plainDb, L.list);
    check("cannot make a link (refused by the database)", "error" in pc && pc.error === "notAllowed", JSON.stringify(pc));
    check("cannot read the open links", await threw(() => listOpenInvites(plainDb, L.list)));
    check("cannot cancel a link by its id", await threw(() => revokeListInvite(plainDb, link.id)));
    const pr = await removeListMember(plainDb, L.list, plain2);
    check("cannot remove anyone", "error" in pr && pr.error === "notAllowed", JSON.stringify(pr));
    const strangerDb = dbAs(pg, stranger);
    check("a stranger: no access at all", !(await getListSharing(strangerDb, L.list)).hasAccess);
    check("a stranger cannot make a link (the list is not even readable)", await threw(() => createListInvite(strangerDb, L.list)));
    const direct = await as(pg, "authenticated", stranger, "select * from public.get_org_member_names($1)", [L.org]);
    check("a stranger calling the names function directly is refused", direct.error?.message === "member_not_allowed", JSON.stringify(direct));
    const direct2 = await as(pg, "authenticated", stranger, "select * from public.list_open_invite_links($1)", [L.org]);
    check("…and the open-links function too", direct2.error?.message === "invite_not_allowed", JSON.stringify(direct2));
    const direct3 = await as(pg, "authenticated", stranger, "select public.revoke_invite_link_by_id($1)", [link.id]);
    check("…and cancel-by-id too", direct3.error?.message === "invite_not_allowed", JSON.stringify(direct3));
    const direct4 = await as(pg, "authenticated", owner, "select public.revoke_invite_link_by_id($1)", [randomUUID()]);
    check("cancel of an unknown id → the same 'not allowed'", direct4.error?.message === "invite_not_allowed", JSON.stringify(direct4));
    const anon = await as(pg, "anon", null, "select * from public.get_org_member_names($1)", [L.org]);
    const anon2 = await as(pg, "anon", null, "select public.leave_list_org($1)", [L.org]);
    check("anon cannot call them at all", anon.error !== null && anon2.error !== null);

    // --- [3] Cancel by id -----------------------------------------------------------
    console.log("\n[3] Cancel a link (by id)");
    await revokeListInvite(ownerDb, link.id);
    check("the link leaves 'open links'", (await listOpenInvites(ownerDb, L.list)).length === 0);
    const rev = await one<{ revoked: boolean }>(pg, "select revoked_at is not null as revoked from public.invite_links where id = $1", [link.id]);
    check("and is marked cancelled", rev.revoked);

    // --- [4] Rename / delete: managers only -----------------------------------------
    console.log("\n[4] Rename and delete: managers only (server check + #40 in the database)");
    check(
      "server: a plain member is refused before any write",
      await requireListManager(plainDb, L.list).then(() => false, (e: Error) => e.message === NOT_LIST_MANAGER),
    );
    check("server: the owner passes (the list's org)", (await requireListManager(ownerDb, L.list)) === L.org);
    check("server: a co-manager passes", (await requireListManager(dbAs(pg, coAdmin), L.list)) === L.org);
    check("server: a stranger is refused", await threw(() => requireListManager(strangerDb, L.list)));
    const before = await one<{ name: string }>(pg, "select name from public.shopping_lists where id = $1", [L.list]);
    const dRename = await directWrite(pg, plain, "update public.shopping_lists set name = 'hacked' where id = $1 returning id", [L.list]);
    check("database: a plain member's direct rename changes 0 rows", dRename === 0, String(dRename));
    const dDelete = await directWrite(pg, plain, "delete from public.shopping_lists where id = $1 returning id", [L.list]);
    check("database: a plain member's direct delete removes 0 rows", dDelete === 0, String(dDelete));
    const after = await pg.query("select name from public.shopping_lists where id = $1", [L.list]);
    check("…the list is still there, name unchanged", after.rows.length === 1 && after.rows[0]!.name === before.name, JSON.stringify(after.rows));
    const ownerRename = await directWrite(pg, owner, "update public.shopping_lists set name = name || ' (renamed)' where id = $1 returning id", [L.list]);
    check("database: the owner may rename", ownerRename === 1, String(ownerRename));
    const itemAdd = await directWrite(
      pg,
      plain,
      "insert into public.shopping_list_items (list_id, org_id, owner_id, name) values ($1, $2, $3, 'milk') returning id",
      [L.list, L.org, plain],
    );
    check("a plain member still adds items (only the list itself is locked)", itemAdd === 1, String(itemAdd));

    // --- [5] A list that cannot be shared --------------------------------------------
    console.log("\n[5] A list in a 'general' org cannot be shared");
    const G = await makeListOrg(pg, owner, "G", "general");
    const sG = await getListSharing(ownerDb, G.list);
    check("canShare is false (the 'invite' item is hidden)", sG.hasAccess && sG.canManage && !sG.canShare, JSON.stringify(sG));
    check("…and the database refuses a link there anyway", await threw(() => createListInvite(ownerDb, G.list)));

    // --- [6] Remove ----------------------------------------------------------------------
    console.log("\n[6] Remove members");
    const rm = await removeListMember(ownerDb, L.list, plain2);
    check("the manager removes a plain member", "removed" in rm, JSON.stringify(rm));
    check("the removed member no longer sees the list", !(await canSeeList(pg, plain2, L.list)));
    const sGone = await getListSharing(dbAs(pg, plain2), L.list);
    check("…and the screen gets 'no access' (not an error)", !sGone.hasAccess && !sGone.canManage, JSON.stringify(sGone));
    const rmAdmin = await removeListMember(ownerDb, L.list, coAdmin);
    check("a manager cannot be removed", "error" in rmAdmin && rmAdmin.error === "manager", JSON.stringify(rmAdmin));
    const rmSelf = await removeListMember(ownerDb, L.list, owner);
    check("you cannot remove yourself", "error" in rmSelf && rmSelf.error === "self", JSON.stringify(rmSelf));
    const rmAgain = await removeListMember(ownerDb, L.list, plain2);
    check("removing someone already out → 'not found'", "error" in rmAgain && rmAgain.error === "notFound", JSON.stringify(rmAgain));
    check("the co-manager is still in", await canSeeList(pg, coAdmin, L.list));

    // --- [7] Leave ---------------------------------------------------------------------------
    console.log("\n[7] Leave a list");
    const lOwner = await leaveList(ownerDb, L.list);
    check("a manager cannot leave (remove the others, or delete)", "error" in lOwner && lOwner.error === "manager", JSON.stringify(lOwner));
    const lCo = await leaveList(dbAs(pg, coAdmin), L.list);
    check("…a co-manager neither", "error" in lCo && lCo.error === "manager", JSON.stringify(lCo));
    check("before: the member sees the list", await canSeeList(pg, plain, L.list));
    const lPlain = await leaveList(plainDb, L.list);
    check("a plain member with others on the list leaves", "left" in lPlain, JSON.stringify(lPlain));
    check("after: the list is gone for them", !(await canSeeList(pg, plain, L.list)));
    check("…and the screen gets 'no access'", !(await getListSharing(plainDb, L.list)).hasAccess);
    const lStranger = await as(pg, "authenticated", stranger, "select public.leave_list_org($1)", [L.org]);
    check("a stranger calling leave directly → 'not a member' (checked before any lock)", lStranger.error?.message === "leave_not_member", JSON.stringify(lStranger));
    const lAgain = await leaveList(plainDb, L.list);
    check("leaving again → 'not a member'", "error" in lAgain && lAgain.error === "notMember", JSON.stringify(lAgain));
    const sAfter = await getListSharing(ownerDb, L.list);
    check("the manager's member list no longer has them", sAfter.members.length === 2 && !sAfter.members.some((m) => m.userId === plain), JSON.stringify(sAfter.members));

    // Sole member, not a manager: the owner of S has gone (membership ended).
    const soloUser = await makeUser(pg, "solo", "Solo Member");
    const S = await makeListOrg(pg, stranger, "S");
    const sMemberRole = (await one<{ id: string }>(pg, "select id from public.roles where organization_id = $1 and name = 'Member'", [S.org])).id;
    await roleInsertAs(pg, stranger, await addMembership(pg, soloUser, S.org), sMemberRole, S.org);
    await pg.query("update public.memberships set deleted_at = now() where user_id = $1 and organization_id = $2", [stranger, S.org]);
    const lSolo = await leaveList(dbAs(pg, soloUser), S.list);
    check("the only member left cannot leave (a list never stays empty)", "error" in lSolo && lSolo.error === "soleMember", JSON.stringify(lSolo));
    check("…and is still in", await canSeeList(pg, soloUser, S.list));

    // A plain member of a 'general' org: not a list → refused.
    const gMemberRole = (await one<{ id: string }>(pg, "select id from public.roles where organization_id = $1 and name = 'Member'", [G.org])).id;
    await roleInsertAs(pg, owner, await addMembership(pg, plain2, G.org), gMemberRole, G.org);
    const lGen = await leaveList(dbAs(pg, plain2), G.list);
    check("leave_list_org refuses an org that is not a shopping_list", "error" in lGen && lGen.error === "notList", JSON.stringify(lGen));

    // --- [8] Joined by link, the list is their only org ------------------------------------
    console.log("\n[8] Someone who joined by link can leave, even with no other org");
    const joiner = await makeUser(pg, "joiner", "Link Joiner");
    const c2 = await createListInvite(ownerDb, L.list);
    const code2 = "code" in c2 ? c2.code : "";
    const joined = await as(pg, "authenticated", joiner, "select * from public.join_invite_link($1)", [code2]);
    check("joins by the link", !joined.error, JSON.stringify(joined));
    const orgsBefore = await one<{ n: number }>(pg, "select count(*)::int as n from public.memberships where user_id = $1 and deleted_at is null", [joiner]);
    check("…the list is their only org", orgsBefore.n === 1, JSON.stringify(orgsBefore));
    const lJoin = await leaveList(dbAs(pg, joiner), L.list);
    check("they leave the list", "left" in lJoin, JSON.stringify(lJoin));
    const orgsAfter = await one<{ n: number }>(pg, "select count(*)::int as n from public.memberships where user_id = $1 and deleted_at is null", [joiner]);
    const installs = await one<{ n: number }>(pg, "select count(*)::int as n from public.app_instances where owner_id = $1 and org_id = $2", [joiner, L.org]);
    check("…no org left, and their tool install there is gone", orgsAfter.n === 0 && installs.n === 0, JSON.stringify({ orgsAfter, installs }));
    check("…and the list is gone for them", !(await canSeeList(pg, joiner, L.list)));

    await cleanup(pg);
    console.log("\n(cleaned up test data)\n");
  } finally {
    await pg.end();
  }

  console.log(`RESULT: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err: unknown) => {
  console.error("VERIFY FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
