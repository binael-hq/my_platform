/**
 * Verification harness — SQL-ONLY twin of verify-shopping-list-manager.ts, for
 * "only the list org's manager renames or deletes a shopping list" (migration
 * 20261210000001_shopping_lists_manager_only_writes).
 *
 * WHY A SQL-ONLY TWIN. The supabase-js harness needs the whole local stack
 * (`supabase start`: Postgres + PostgREST + GoTrue). When that stack cannot run,
 * this one needs ONLY a Postgres with the Supabase roles and `auth` schema (e.g.
 * the supabase/postgres Docker image, every migration applied from zero). It
 * tests the SAME policies the same way RLS sees an API call: inside a
 * transaction, `set local role authenticated` plus the user's JWT claims in
 * `request.jwt.claims`, so `auth.uid()` is that user. What it does NOT cover is
 * the HTTP layer (PostgREST) in front of it — the policies are the boundary.
 *
 * Fixtures mirror a real list: ONE root org holding ONE list; the OWNER holds the
 * org's is_admin "Admin" role, the MEMBER holds a plain "Member" role with NO
 * permissions (as an invited person will), and an OUTSIDER belongs to another
 * org only. Fixtures are written by the connecting role (the tables' owner, so
 * RLS does not apply to it); every "refused" result is confirmed by reading the
 * row back the same way.
 *
 *   A. member: can READ the list (positive control), but RENAME and DELETE of the
 *      list row affect zero rows.
 *   B. member: add, check, edit, delete an item and "clear bought" — all work.
 *   C. outsider: sees nothing (list, items) and changes nothing.
 *   D. key-liveness: a role bound to members.manage, attached to the member, lets
 *      them rename; detaching it shuts them out again.
 *   E. owner: rename works, delete works, and the items go with the list.
 *
 * NON-VACUITY: run WITHOUT the migration and it MUST FAIL on A (and on D's
 * "after detaching" check). If A passes without the migration, it tests nothing.
 *
 * Env: SUPABASE_DB_URL (default: the local stack's 127.0.0.1:54322). Refuses any
 * non-local host (db-guard), because it WRITES.
 *
 * Run:  SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres \
 *         pnpm --filter @platform/db run verify:shopping-list-manager-sql
 */
import { randomUUID } from "node:crypto";
import { Client } from "pg";

import { ESCAPE_HATCH_VAR, LOCAL_DB_URL, evaluateTargets } from "./db-guard";

const DB_URL = process.env.SUPABASE_DB_URL ?? LOCAL_DB_URL;

// FIRST: refuse a non-local database. Only the DB URL matters here (no HTTP API).
const verdict = evaluateTargets(
  [{ variable: "SUPABASE_DB_URL", value: DB_URL }],
  process.env[ESCAPE_HATCH_VAR],
);
if (!verdict.allowed) {
  console.error(`\n✗ REFUSING TO RUN verify-shopping-list-manager-sql.ts — it WRITES.\n  ${verdict.reason}\n`);
  process.exit(1);
}

const PREFIX = "ShopManagerSql Test";
const LIST_NAME = `${PREFIX} list`;
const EMAILS = {
  owner: "sms-owner@shopmanager.test",
  member: "sms-member@shopmanager.test",
  outsider: "sms-outsider@shopmanager.test",
};

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

/**
 * Inside an open transaction: become `role` acting for `userId`. Sets BOTH the
 * JSON claims (what today's auth.uid() reads) and the legacy per-claim setting
 * (what the bare supabase/postgres image's original auth.uid() reads, before
 * GoTrue's own migrations replace it) — so auth.uid() is the user either way.
 */
async function actAs(pg: Client, role: "authenticated" | "service_role", userId: string): Promise<void> {
  await pg.query(`set local role ${role}`);
  await pg.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: userId, role }),
  ]);
  await pg.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
}

interface AsResult {
  rows: number;
  error: { code: string; message: string } | null;
}

/**
 * Run ONE statement as `userId` through RLS: its own transaction, the
 * `authenticated` role, and the user's JWT claims (what PostgREST sets for an API
 * call). Returns the affected/returned row count, or the error.
 */
async function asUser(pg: Client, userId: string, sql: string, params: unknown[] = []): Promise<AsResult> {
  await pg.query("begin");
  try {
    await actAs(pg, "authenticated", userId);
    const res = await pg.query(sql, params);
    await pg.query("commit");
    return { rows: res.rowCount ?? 0, error: null };
  } catch (err) {
    await pg.query("rollback");
    const e = err as { code?: string; message?: string };
    return { rows: 0, error: { code: e.code ?? "", message: e.message ?? String(err) } };
  }
}

/** A role write with `actingUserId`'s authority (the escalation guard reads auth.uid()). */
async function roleWriteAs(
  pg: Client,
  op: "insert" | "delete",
  actingUserId: string,
  membershipId: string,
  roleId: string,
  orgId: string,
): Promise<void> {
  await pg.query("begin");
  try {
    await actAs(pg, "service_role", actingUserId);
    if (op === "insert") {
      await pg.query(
        "insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)",
        [membershipId, roleId, orgId],
      );
    } else {
      await pg.query("delete from public.membership_roles where membership_id = $1 and role_id = $2", [
        membershipId,
        roleId,
      ]);
    }
    await pg.query("commit");
  } catch (err) {
    await pg.query("rollback");
    throw new Error(`${op} role as ${actingUserId}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function one<T>(pg: Client, sql: string, params: unknown[] = []): Promise<T> {
  const res = await pg.query(sql, params);
  if (res.rows.length !== 1) throw new Error(`expected one row: ${sql}`);
  return res.rows[0] as T;
}

async function makeUser(pg: Client, email: string): Promise<string> {
  const id = randomUUID();
  await pg.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
  await pg.query("insert into public.users (id, email, display_name) values ($1, $2, $2)", [id, email]);
  return id;
}

async function makeOrg(pg: Client, name: string): Promise<string> {
  return (await one<{ id: string }>(pg, "insert into public.organizations (name) values ($1) returning id", [
    `${PREFIX} — ${name}`,
  ])).id;
}

async function addMembership(pg: Client, userId: string, orgId: string): Promise<string> {
  return (await one<{ id: string }>(
    pg,
    "insert into public.memberships (user_id, organization_id) values ($1, $2) returning id",
    [userId, orgId],
  )).id;
}

async function makeRole(pg: Client, orgId: string, name: string, isAdmin: boolean): Promise<string> {
  return (await one<{ id: string }>(
    pg,
    "insert into public.roles (organization_id, name, is_admin) values ($1, $2, $3) returning id",
    [orgId, name, isAdmin],
  )).id;
}

/** The org's FIRST role assignment — bootstrap-exempt from the escalation guard. */
async function holdFirstRole(pg: Client, membershipId: string, roleId: string, orgId: string): Promise<void> {
  await pg.query("insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)", [
    membershipId,
    roleId,
    orgId,
  ]);
}

async function cleanup(pg: Client): Promise<void> {
  // Orgs first: org_id cascades to lists, items, memberships, roles. Lists and
  // items reference users with NO ACTION, so they must go before the users.
  await pg.query("delete from public.organizations where name like $1", [`${PREFIX}%`]);
  const emails = Object.values(EMAILS);
  await pg.query("delete from public.users where email = any($1)", [emails]);
  await pg.query("delete from auth.users where email = any($1)", [emails]);
}

async function storedListName(pg: Client, listId: string): Promise<string | null> {
  const res = await pg.query("select name from public.shopping_lists where id = $1", [listId]);
  return res.rows.length === 1 ? (res.rows[0] as { name: string }).name : null;
}

async function main(): Promise<void> {
  const isLocalDb = /@(localhost|127\.0\.0\.1)[:/]/.test(DB_URL);
  const pg = new Client({ connectionString: DB_URL, ssl: isLocalDb ? undefined : true });
  await pg.connect();

  try {
    const migrated = await pg.query(
      "select 1 from pg_policies where tablename = 'shopping_lists' and policyname = 'update shopping lists you may write' and qual like '%members.manage%'",
    );
    console.log(`\nMigration 20261210000001 present in this DB: ${migrated.rows.length === 1 ? "YES" : "NO"}`);

    await cleanup(pg);

    // --- Fixtures -----------------------------------------------------------
    const listOrg = await makeOrg(pg, "list org");
    const otherOrg = await makeOrg(pg, "outsider org");
    const ownerId = await makeUser(pg, EMAILS.owner);
    const memberId = await makeUser(pg, EMAILS.member);
    const outsiderId = await makeUser(pg, EMAILS.outsider);

    const ownerMembership = await addMembership(pg, ownerId, listOrg);
    const memberMembership = await addMembership(pg, memberId, listOrg);
    const outsiderMembership = await addMembership(pg, outsiderId, otherOrg);

    const adminRole = await makeRole(pg, listOrg, "Admin", true);
    const memberRole = await makeRole(pg, listOrg, "Member", false);
    await holdFirstRole(pg, ownerMembership, adminRole, listOrg);
    await roleWriteAs(pg, "insert", ownerId, memberMembership, memberRole, listOrg);
    const outsiderRole = await makeRole(pg, otherOrg, "Admin", true);
    await holdFirstRole(pg, outsiderMembership, outsiderRole, otherOrg);

    const listId = (await one<{ id: string }>(
      pg,
      "insert into public.shopping_lists (org_id, owner_id, name) values ($1, $2, $3) returning id",
      [listOrg, ownerId, LIST_NAME],
    )).id;
    const ownerItemId = (await one<{ id: string }>(
      pg,
      "insert into public.shopping_list_items (org_id, owner_id, list_id, name) values ($1, $2, $3, 'owner milk') returning id",
      [listOrg, ownerId, listId],
    )).id;

    console.log(`Seeded "${PREFIX}": a list org (owner=Admin, member=Member), an outsider org, one list, one item.`);

    // --- [A] member cannot rename or delete the list ------------------------
    console.log("\n[A] member — reads the list, but cannot rename or delete it");
    const aRead = await asUser(pg, memberId, "select id from public.shopping_lists where id = $1", [listId]);
    check("A: member CAN read the list (positive control)", aRead.rows === 1, aRead.error?.message ?? "");

    const aRen = await asUser(pg, memberId, "update public.shopping_lists set name = 'member renamed' where id = $1", [listId]);
    const nameAfter = await storedListName(pg, listId);
    check(
      "A: member RENAME affects zero rows",
      aRen.rows === 0 && nameAfter === LIST_NAME,
      `rows=${aRen.rows}, stored=${JSON.stringify(nameAfter)}, error=${JSON.stringify(aRen.error?.message ?? null)}`,
    );
    if (nameAfter !== LIST_NAME) await pg.query("update public.shopping_lists set name = $2 where id = $1", [listId, LIST_NAME]);

    // Inside a transaction we ROLL BACK whatever happens, so a pre-migration
    // "success" does not destroy the list the rest of the run needs.
    await pg.query("begin");
    await actAs(pg, "authenticated", memberId);
    let delRows = 0;
    let delErr: string | null = null;
    try {
      delRows = (await pg.query("delete from public.shopping_lists where id = $1", [listId])).rowCount ?? 0;
    } catch (err) {
      delErr = err instanceof Error ? err.message : String(err);
    }
    await pg.query("rollback");
    check(
      "A: member DELETE affects zero rows",
      delRows === 0 && delErr === null,
      `rows=${delRows} (rolled back either way), error=${JSON.stringify(delErr)}`,
    );

    // --- [B] member still works the items -----------------------------------
    console.log("\n[B] member — adds, checks, edits and deletes items");
    const memberItemId = randomUUID();
    const bAdd = await asUser(
      pg,
      memberId,
      "insert into public.shopping_list_items (id, org_id, owner_id, list_id, name) values ($1, $2, $3, $4, 'member bread')",
      [memberItemId, listOrg, memberId, listId],
    );
    check("B: member ADDS an item", bAdd.rows === 1, bAdd.error?.message ?? "");

    const bCheck = await asUser(pg, memberId, "update public.shopping_list_items set checked = true, updated_at = now() where id = $1", [ownerItemId]);
    check("B: member CHECKS an item (the owner's)", bCheck.rows === 1, bCheck.error?.message ?? "");

    const bEdit = await asUser(
      pg,
      memberId,
      "update public.shopping_list_items set name = 'member bread 2', quantity = '2', updated_at = now() where id = $1",
      [memberItemId],
    );
    check("B: member EDITS an item", bEdit.rows === 1, bEdit.error?.message ?? "");

    const bDel = await asUser(pg, memberId, "delete from public.shopping_list_items where id = $1", [memberItemId]);
    check("B: member DELETES an item", bDel.rows === 1, bDel.error?.message ?? "");

    const bClear = await asUser(pg, memberId, "delete from public.shopping_list_items where list_id = $1 and checked = true", [listId]);
    check("B: member CLEARS BOUGHT items", bClear.rows === 1, bClear.error?.message ?? "");

    const freshItemId = (await one<{ id: string }>(
      pg,
      "insert into public.shopping_list_items (org_id, owner_id, list_id, name) values ($1, $2, $3, 'owner eggs') returning id",
      [listOrg, ownerId, listId],
    )).id;

    // --- [C] outsider sees and touches nothing ------------------------------
    console.log("\n[C] outsider — sees nothing, changes nothing");
    const cList = await asUser(pg, outsiderId, "select id from public.shopping_lists where id = $1", [listId]);
    check("C: outsider sees ZERO lists", cList.rows === 0 && cList.error === null, cList.error?.message ?? "");
    const cItems = await asUser(pg, outsiderId, "select id from public.shopping_list_items where list_id = $1", [listId]);
    check("C: outsider sees ZERO items", cItems.rows === 0 && cItems.error === null, cItems.error?.message ?? "");

    const cRen = await asUser(pg, outsiderId, "update public.shopping_lists set name = 'outsider renamed' where id = $1", [listId]);
    check("C: outsider RENAME affects zero rows", cRen.rows === 0 && (await storedListName(pg, listId)) === LIST_NAME);
    const cDel = await asUser(pg, outsiderId, "delete from public.shopping_lists where id = $1", [listId]);
    check("C: outsider DELETE affects zero rows", cDel.rows === 0 && (await storedListName(pg, listId)) !== null);

    const cAdd = await asUser(
      pg,
      outsiderId,
      "insert into public.shopping_list_items (org_id, owner_id, list_id, name) values ($1, $2, $3, 'outsider item')",
      [listOrg, outsiderId, listId],
    );
    check(
      "C: outsider ADD item is rejected by RLS",
      cAdd.error !== null && (cAdd.error.code === "42501" || /row-level security/i.test(cAdd.error.message)),
      JSON.stringify(cAdd.error?.message ?? null),
    );
    const cUpd = await asUser(pg, outsiderId, "update public.shopping_list_items set checked = true where id = $1", [freshItemId]);
    const cItemDel = await asUser(pg, outsiderId, "delete from public.shopping_list_items where id = $1", [freshItemId]);
    const fresh = await pg.query("select checked from public.shopping_list_items where id = $1", [freshItemId]);
    check(
      "C: outsider CHECK / DELETE item affect zero rows",
      cUpd.rows === 0 && cItemDel.rows === 0 && fresh.rows.length === 1 && (fresh.rows[0] as { checked: boolean }).checked === false,
    );

    // --- [D] key-liveness ---------------------------------------------------
    console.log("\n[D] key-liveness — a role bound to members.manage opens rename");
    const perm = await pg.query("select id from public.permissions where key = 'members.manage'");
    if (perm.rows.length !== 1) {
      check("D: permission 'members.manage' exists (precondition)", false, "missing");
    } else {
      const permId = (perm.rows[0] as { id: string }).id;
      const gateRole = await makeRole(pg, listOrg, "gate-test", false);
      await pg.query("insert into public.role_permissions (role_id, permission_id) values ($1, $2)", [gateRole, permId]);
      await roleWriteAs(pg, "insert", ownerId, memberMembership, gateRole, listOrg);

      const dRen = await asUser(pg, memberId, "update public.shopping_lists set name = $2 where id = $1", [listId, `${PREFIX} gate`]);
      check("D: with members.manage attached, member CAN rename", dRen.rows === 1, dRen.error?.message ?? "");

      await roleWriteAs(pg, "delete", ownerId, memberMembership, gateRole, listOrg);
      const dRen2 = await asUser(pg, memberId, "update public.shopping_lists set name = 'member again' where id = $1", [listId]);
      check(
        "D: after detaching it, member RENAME affects zero rows again",
        dRen2.rows === 0 && (await storedListName(pg, listId)) === `${PREFIX} gate`,
        `rows=${dRen2.rows}`,
      );
      await pg.query("delete from public.roles where id = $1", [gateRole]);
    }

    // --- [E] owner renames and deletes --------------------------------------
    console.log("\n[E] owner (the org's Admin) — renames and deletes");
    const eRen = await asUser(pg, ownerId, "update public.shopping_lists set name = $2, updated_at = now() where id = $1", [
      listId,
      `${PREFIX} renamed`,
    ]);
    check(
      "E: owner RENAMES the list",
      eRen.rows === 1 && (await storedListName(pg, listId)) === `${PREFIX} renamed`,
      eRen.error?.message ?? "",
    );

    const eDel = await asUser(pg, ownerId, "delete from public.shopping_lists where id = $1 and org_id = $2", [listId, listOrg]);
    const itemsLeft = await pg.query("select id from public.shopping_list_items where list_id = $1", [listId]);
    check(
      "E: owner DELETES the list, and its items go with it",
      eDel.rows === 1 && (await storedListName(pg, listId)) === null && itemsLeft.rows.length === 0,
      eDel.error?.message ?? "",
    );

    await cleanup(pg);
    console.log("\n(cleaned up test orgs, users, roles, memberships, lists, items)\n");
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
