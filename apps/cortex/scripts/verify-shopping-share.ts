/**
 * Verification harness — sharing a shopping list (PR 5/5, ARCHITECTURE.md #57)
 * against the REAL database functions (#41 and 20261212000000) on a throwaway
 * local Postgres.
 *
 * It drives the app's own core (tools/shopping/share-core.ts: what the server
 * intents call) with a small client that runs each call the way PostgREST does:
 * its own transaction, `set local role authenticated` and the user's JWT claims.
 * The list's org is read under RLS as that user, exactly as share-logic.ts does.
 *
 * "Leave" reuses @platform/auth's leaveOrganizationForCurrentUser, which needs
 * PostgREST (not in this container): here its WRITE (the membership
 * soft-delete) is applied as it would be, and the check is what the leaver can
 * still see. Its guards' wording is covered by the smoke test.
 *
 * Run (from the repo root):
 *   bash packages/db/scripts/local-pg/run.sh ../../apps/cortex/scripts/verify-shopping-share.ts
 *
 * Refuses any non-local database (db-guard), because it WRITES.
 */
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import path from "node:path";

import { ESCAPE_HATCH_VAR, LOCAL_DB_URL, evaluateTargets } from "../../../packages/db/scripts/db-guard";
import {
  createListInvite,
  getListSharing,
  listOpenInvites,
  removeListMember,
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
    return { data: null, error: { message: (err as Error).message } };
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
async function makeListOrg(pg: PgClient, ownerId: string, name: string): Promise<ListOrg> {
  const org = (await one<{ id: string }>(
    pg,
    "insert into public.organizations (name, kind) values ($1, 'shopping_list') returning id",
    [`${PREFIX} — ${name}`],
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
  revoke_invite_link: { sql: "select public.revoke_invite_link($1) as v", scalar: true },
  remove_org_member: { sql: "select public.remove_org_member($1, $2) as v", scalar: true },
};

/** The core's client, backed by Postgres as `userId` — like share-logic.ts. */
function dbAs(pg: PgClient, userId: string): ShareDb {
  return {
    async rpc(fn, args) {
      const call = CALLS[fn];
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
  };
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
    // A second org for the plain members, so leaving L is not their last org.
    for (const u of [plain, plain2]) await makeListOrg(pg, u, `own-${u.slice(0, 6)}`);

    // --- [1] A manager makes a link ---------------------------------------------
    console.log("\n[1] A manager invites");
    const ownerDb = dbAs(pg, owner);
    const sOwner = await getListSharing(ownerDb, L.list);
    check("the owner is a manager of the list", sOwner.hasAccess && sOwner.canManage, JSON.stringify(sOwner));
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
    const target = await one<{ org_id: string; target_id: string }>(pg, "select org_id, target_id from public.invite_links where code = $1", [code]);
    check("…in the list's own org, pointing at the list", target.org_id === L.org && target.target_id === L.list);
    const open = await listOpenInvites(ownerDb, L.list);
    check(
      "'open links' shows it, with an expiry about 7 days ahead",
      open.length === 1 && open[0]!.code === code && Math.abs(Date.parse(open[0]!.expiresAt) - Date.now() - 7 * 86400e3) < 3600e3,
      JSON.stringify(open),
    );

    // --- [2] A plain member cannot ------------------------------------------------
    console.log("\n[2] A plain member cannot manage");
    const plainDb = dbAs(pg, plain);
    const sPlain = await getListSharing(plainDb, L.list);
    check("a plain member: access, not a manager, no member list", sPlain.hasAccess && !sPlain.canManage && sPlain.members.length === 0, JSON.stringify(sPlain));
    const pc = await createListInvite(plainDb, L.list);
    check("cannot make a link (refused by the database)", "error" in pc && pc.error === "notAllowed", JSON.stringify(pc));
    check("cannot read the open links", await threw(() => listOpenInvites(plainDb, L.list)));
    check("cannot cancel a link", await threw(() => revokeListInvite(plainDb, code)));
    const pr = await removeListMember(plainDb, L.list, plain2);
    check("cannot remove anyone", "error" in pr && pr.error === "notAllowed", JSON.stringify(pr));
    const strangerDb = dbAs(pg, stranger);
    check("a stranger: no access at all", !(await getListSharing(strangerDb, L.list)).hasAccess);
    check("a stranger cannot make a link (the list is not even readable)", await threw(() => createListInvite(strangerDb, L.list)));
    const direct = await as(pg, "authenticated", stranger, "select * from public.get_org_member_names($1)", [L.org]);
    check("a stranger calling the names function directly is refused", direct.error?.message === "member_not_allowed", JSON.stringify(direct));
    const direct2 = await as(pg, "authenticated", stranger, "select * from public.list_open_invite_links($1)", [L.org]);
    check("…and the open-links function too", direct2.error?.message === "invite_not_allowed", JSON.stringify(direct2));
    const anon = await as(pg, "anon", null, "select * from public.get_org_member_names($1)", [L.org]);
    check("anon cannot call them at all", anon.error !== null);

    // --- [3] Cancel -------------------------------------------------------------------
    console.log("\n[3] Cancel a link");
    await revokeListInvite(ownerDb, code);
    check("the link leaves 'open links'", (await listOpenInvites(ownerDb, L.list)).length === 0);
    const rev = await one<{ revoked: boolean }>(pg, "select revoked_at is not null as revoked from public.invite_links where code = $1", [code]);
    check("and is marked cancelled", rev.revoked);

    // --- [4] Remove ----------------------------------------------------------------------
    console.log("\n[4] Remove members");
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

    // --- [5] Leave --------------------------------------------------------------------------
    console.log("\n[5] A member leaves (the existing leave's write, applied directly)");
    check("before: the member sees the list", await canSeeList(pg, plain, L.list));
    await pg.query("update public.memberships set deleted_at = now() where user_id = $1 and organization_id = $2 and deleted_at is null", [plain, L.org]);
    check("after: the list is gone for them", !(await canSeeList(pg, plain, L.list)));
    check("…and the screen gets 'no access'", !(await getListSharing(dbAs(pg, plain), L.list)).hasAccess);
    const sAfter = await getListSharing(ownerDb, L.list);
    check("the manager's member list no longer has them", sAfter.members.length === 2 && !sAfter.members.some((m) => m.userId === plain), JSON.stringify(sAfter.members));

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
