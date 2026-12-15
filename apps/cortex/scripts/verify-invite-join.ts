/**
 * Verification harness — the invite page's join (PR 4/5, ARCHITECTURE.md #63)
 * against the REAL #41 functions on a throwaway local Postgres.
 *
 * It drives the app's own code — `joinInviteCore` (what the "Continue" action
 * calls), `joinErrorKey` (the line the user sees) and `invitePageState` (what
 * the page shows) — with a tiny client that runs each call the way PostgREST
 * does: its own transaction, `set local role authenticated` (or anon) and the
 * user's JWT claims, so auth.uid() is that user.
 *
 * Run (from the repo root; builds the container, applies EVERY migration from
 * zero, runs this file, deletes the container):
 *   bash packages/db/scripts/local-pg/run.sh ../../apps/cortex/scripts/verify-invite-join.ts
 *
 * Refuses any non-local database (db-guard), because it WRITES.
 */
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import path from "node:path";

/** The little of `pg`'s Client used here (the app has no `pg` types). */
interface PgClient {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
}

import { ESCAPE_HATCH_VAR, LOCAL_DB_URL, evaluateTargets } from "../../../packages/db/scripts/db-guard";
import { joinInviteCore, type InviteRpcClient } from "../src/lib/invite-join-core";
import { invitePageState, joinErrorKey, type PublicInviteRow } from "../src/lib/invite-links";

// `pg` is a dependency of @platform/db, not of the app: load it from there.
const requireFromDb = createRequire(path.resolve(__dirname, "../../../packages/db/package.json"));
const { Client } = requireFromDb("pg") as { Client: new (o: { connectionString: string }) => PgClient };

const DB_URL = process.env.SUPABASE_DB_URL ?? LOCAL_DB_URL;
const verdict = evaluateTargets([{ variable: "SUPABASE_DB_URL", value: DB_URL }], process.env[ESCAPE_HATCH_VAR]);
if (!verdict.allowed) {
  console.error(`\n✗ REFUSING TO RUN verify-invite-join.ts — it WRITES.\n  ${verdict.reason}\n`);
  process.exit(1);
}

const PREFIX = "InviteJoin Test";
const EMAIL_DOMAIN = "@invitejoin.test";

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

/** The app's client shape, backed by Postgres as `userId` (null = no user). */
function clientAs(pg: PgClient, role: DbRole, userId: string | null): InviteRpcClient {
  return {
    rpc: (fn, args) => as(pg, role, userId, `select * from public.${fn}($1)`, [args.p_code]),
  };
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

async function createLink(pg: PgClient, userId: string, lo: ListOrg): Promise<string> {
  const r = await as(pg, "authenticated", userId, "select public.create_invite_link($1, 'shopping', $2) as code", [lo.org, lo.list]);
  if (r.error) throw new Error(`create_invite_link failed: ${r.error.message}`);
  return (r.data as Array<{ code: string }>)[0]!.code;
}

/** What the page would show for this code (anon, like a signed-out visitor). */
async function pageKind(pg: PgClient, code: string, signedIn = false): Promise<string> {
  const r = await as(pg, "anon", null, "select * from public.get_public_invite($1)", [code]);
  const row = r.error ? null : ((r.data as PublicInviteRow[])[0] ?? null);
  return invitePageState({ codeOk: true, failed: r.error !== null, row, signedIn }).kind;
}

async function uses(pg: PgClient, code: string): Promise<number> {
  return (await one<{ uses: number }>(pg, "select uses from public.invite_links where code = $1", [code])).uses;
}

async function isMember(pg: PgClient, userId: string, orgId: string): Promise<boolean> {
  const r = await pg.query(
    "select 1 from public.memberships where user_id = $1 and organization_id = $2 and deleted_at is null",
    [userId, orgId],
  );
  return (r.rowCount ?? 0) > 0;
}

async function cleanup(pg: PgClient): Promise<void> {
  await pg.query("delete from public.organizations where name like $1", [`${PREFIX}%`]);
  await pg.query("delete from public.users where email like $1", [`%${EMAIL_DOMAIN}`]);
  await pg.query("delete from auth.users where email like $1", [`%${EMAIL_DOMAIN}`]);
}

async function main(): Promise<void> {
  const pg = new Client({ connectionString: DB_URL });
  await pg.connect();
  try {
    await cleanup(pg);
    const owner = await makeUser(pg, "owner", "Dana Owner");
    const newcomer = await makeUser(pg, "newcomer", "New Comer"); // no org at all
    const second = await makeUser(pg, "second", "Second Person");
    const L = await makeListOrg(pg, owner, "L");

    // --- [1] The page (GET) never joins -------------------------------------
    console.log("\n[1] Opening the page never joins");
    const code = await createLink(pg, owner, L);
    check("a fresh link shows the invitation (signed out)", (await pageKind(pg, code)) === "signedOut");
    for (let i = 0; i < 3; i++) await pageKind(pg, code); // a preview bot, three times
    check("opening it (like a preview bot) used nothing", (await uses(pg, code)) === 0);
    const pv = await as(pg, "anon", null, "select * from public.get_public_invite($1)", [code]);
    const pvText = JSON.stringify(pv.data);
    check(
      "the preview has the list's and inviter's names, no email, no id",
      pvText.includes("L list") && pvText.includes("Dana Owner") && !pvText.includes("@") && !pvText.includes(L.org),
      pvText,
    );

    // --- [2] Signed out: the action never reaches the join --------------------
    console.log("\n[2] Not signed in");
    const anonTry = await joinInviteCore(clientAs(pg, "anon", null), code);
    check("as anon the database refuses (no join)", !anonTry.ok, JSON.stringify(anonTry));
    const noUser = await joinInviteCore(clientAs(pg, "authenticated", null), code);
    check("a request without a user → 'not authenticated' (the action sends to login)", !noUser.ok && noUser.notAuthenticated, JSON.stringify(noUser));
    check("still unused", (await uses(pg, code)) === 0);

    // --- [3] Success ---------------------------------------------------------
    console.log("\n[3] A newcomer with no org joins");
    const ok = await joinInviteCore(clientAs(pg, "authenticated", newcomer), code);
    check(
      "joined: the list's org and the list's address",
      ok.ok && ok.orgId === L.org && ok.destination === `/tools/shopping?list=${L.list}`,
      JSON.stringify(ok),
    );
    check("is a member now", await isMember(pg, newcomer, L.org));
    const roles = await pg.query(
      `select r.name, r.is_admin from public.membership_roles mr join public.memberships m on m.id = mr.membership_id
        join public.roles r on r.id = mr.role_id where m.user_id = $1 and m.organization_id = $2`,
      [newcomer, L.org],
    );
    check("as a plain Member", roles.rows.length === 1 && roles.rows[0].name === "Member" && !roles.rows[0].is_admin, JSON.stringify(roles.rows));
    const inst = await pg.query(
      "select 1 from public.app_instances ai join public.app_definitions d on d.id = ai.definition_id where ai.owner_id = $1 and ai.org_id = $2 and d.key = 'shopping'",
      [newcomer, L.org],
    );
    check("the shopping tool is installed for them there", (inst.rowCount ?? 0) === 1);
    check("the link is used once", (await uses(pg, code)) === 1);

    // --- [4] Already a member -------------------------------------------------
    console.log("\n[4] Already a member opens the same (used) link again");
    check("the page shows it as no longer valid", (await pageKind(pg, code, true)) === "invalid");
    const again = await joinInviteCore(clientAs(pg, "authenticated", newcomer), code);
    check("'already joined' still opens the list", again.ok && again.destination === `/tools/shopping?list=${L.list}`, JSON.stringify(again));
    check("and uses nothing more", (await uses(pg, code)) === 1);

    // --- [4b] "Already joined?" (member only) ------------------------------------
    console.log("\n[4b] 'Already joined? Open the list' — members only, never joins");
    const memberOnly = await joinInviteCore(clientAs(pg, "authenticated", newcomer), code, "memberOnly");
    check("a member on the used link → the list", memberOnly.ok && memberOnly.destination === `/tools/shopping?list=${L.list}`, JSON.stringify(memberOnly));
    check("…and nothing is used", (await uses(pg, code)) === 1);
    const freshCode = await createLink(pg, owner, L);
    const outsider = await makeUser(pg, "outsider", "Out Sider");
    const sneaky = await joinInviteCore(clientAs(pg, "authenticated", outsider), freshCode, "memberOnly");
    check(
      "a NON-member on a VALID link → the one 'no longer valid' line",
      !sneaky.ok && !sneaky.notAuthenticated && joinErrorKey(sneaky.code) === "invite.invalid",
      JSON.stringify(sneaky),
    );
    check("…the link stays unused", (await uses(pg, freshCode)) === 0);
    check("…and they did NOT join", !(await isMember(pg, outsider, L.org)));
    check("…the link still shows as a valid invitation", (await pageKind(pg, freshCode)) === "signedOut");

    // --- [4c] Same conditions as join's member path -------------------------------
    console.log("\n[4c] 'Already joined' checks what join's member path checks");
    const mOwner = await makeUser(pg, "mowner", "M Owner");
    const mMember = await makeUser(pg, "mmember", "M Member");
    const M = await makeListOrg(pg, mOwner, "M");
    const mCode = await createLink(pg, mOwner, M);
    const mJoin = await joinInviteCore(clientAs(pg, "authenticated", mMember), mCode);
    check("(setup) a member joins list M", mJoin.ok, JSON.stringify(mJoin));
    const before = await joinInviteCore(clientAs(pg, "authenticated", mMember), mCode, "memberOnly");
    check("while all is well, 'already joined' opens the list", before.ok, JSON.stringify(before));
    await pg.query(
      "delete from public.app_instances ai using public.app_definitions d where d.id = ai.definition_id and d.key = 'shopping' and ai.org_id = $1",
      [M.org],
    );
    const viaJoin = await joinInviteCore(clientAs(pg, "authenticated", mMember), mCode);
    const viaMember = await joinInviteCore(clientAs(pg, "authenticated", mMember), mCode, "memberOnly");
    check("tool no longer installed: join's member path refuses", !viaJoin.ok && !viaJoin.notAuthenticated && viaJoin.code === "invite_invalid", JSON.stringify(viaJoin));
    check("…and 'already joined' refuses the same way", !viaMember.ok && !viaMember.notAuthenticated && viaMember.code === "invite_invalid", JSON.stringify(viaMember));

    // --- [5] Used ----------------------------------------------------------------
    console.log("\n[5] Someone else tries the used link");
    const used = await joinInviteCore(clientAs(pg, "authenticated", second), code);
    check("refused: the one 'no longer valid' line", !used.ok && !used.notAuthenticated && joinErrorKey(used.code) === "invite.invalid", JSON.stringify(used));
    check("not a member", !(await isMember(pg, second, L.org)));

    // --- [6] Expired -------------------------------------------------------------
    console.log("\n[6] Expired link");
    const expCode = await createLink(pg, owner, L);
    await pg.query("update public.invite_links set expires_at = now() - interval '1 minute' where code = $1", [expCode]);
    check("the page shows the one 'no longer valid' line", (await pageKind(pg, expCode)) === "invalid");
    const exp = await joinInviteCore(clientAs(pg, "authenticated", second), expCode);
    check("refused: the one 'no longer valid' line", !exp.ok && !exp.notAuthenticated && joinErrorKey(exp.code) === "invite.invalid", JSON.stringify(exp));
    check("not a member, link unused", !(await isMember(pg, second, L.org)) && (await uses(pg, expCode)) === 0);

    // --- [7] The inviter was removed ---------------------------------------------
    console.log("\n[7] The inviter was removed from the list");
    const coAdmin = await makeUser(pg, "coadmin", "Co Admin");
    const adminRole = (await one<{ id: string }>(pg, "select id from public.roles where organization_id = $1 and name = 'Admin'", [L.org])).id;
    const coM = await addMembership(pg, coAdmin, L.org);
    await roleInsertAs(pg, owner, coM, adminRole, L.org);
    const coCode = await createLink(pg, coAdmin, L);
    await pg.query("update public.memberships set deleted_at = now() where id = $1", [coM]);
    check("the page shows the one 'no longer valid' line", (await pageKind(pg, coCode)) === "invalid");
    const lost = await joinInviteCore(clientAs(pg, "authenticated", second), coCode);
    check(
      "refused: the one 'no longer valid' line",
      !lost.ok && !lost.notAuthenticated && joinErrorKey(lost.code) === "invite.invalid",
      JSON.stringify(lost),
    );
    check("not a member, link unused", !(await isMember(pg, second, L.org)) && (await uses(pg, coCode)) === 0);

    // --- [8] Revoked and unknown ---------------------------------------------------
    console.log("\n[8] Revoked and unknown codes");
    const revCode = await createLink(pg, owner, L);
    await as(pg, "authenticated", owner, "select public.revoke_invite_link($1)", [revCode]);
    check("revoked: the page shows the one line", (await pageKind(pg, revCode)) === "invalid");
    const rev = await joinInviteCore(clientAs(pg, "authenticated", second), revCode);
    check("revoked: the one 'no longer valid' line", !rev.ok && !rev.notAuthenticated && joinErrorKey(rev.code) === "invite.invalid", JSON.stringify(rev));
    const unknown = "Z".repeat(32);
    check("unknown: the page shows the SAME line", (await pageKind(pg, unknown)) === "invalid");
    const unk = await joinInviteCore(clientAs(pg, "authenticated", second), unknown);
    check("unknown: 'no longer valid' line", !unk.ok && !unk.notAuthenticated && joinErrorKey(unk.code) === "invite.invalid", JSON.stringify(unk));

    // --- [8b] "Already joined?" by a non-member on every dead link ---------------
    console.log("\n[8b] A non-member's 'already joined' — one line for every reason");
    const reasons: Array<[string, string]> = [
      ["used", code], ["expired", expCode], ["inviter removed", coCode], ["cancelled", revCode], ["unknown", unknown],
    ];
    const lines = new Set<string>();
    for (const [, c] of reasons) {
      const r = await joinInviteCore(clientAs(pg, "authenticated", outsider), c, "memberOnly");
      lines.add(r.ok ? "JOINED" : r.notAuthenticated ? "login" : joinErrorKey(r.code));
    }
    check("used / expired / inviter removed / cancelled / unknown → the SAME line", lines.size === 1 && lines.has("invite.invalid"), [...lines].join(","));
    check("…and the outsider is still not a member", !(await isMember(pg, outsider, L.org)));
    const continueLines = new Set<string>();
    for (const [, c] of reasons) {
      const r = await joinInviteCore(clientAs(pg, "authenticated", outsider), c);
      continueLines.add(r.ok ? "JOINED" : r.notAuthenticated ? "login" : joinErrorKey(r.code));
    }
    check(
      "'Continue' on the same five dead links → the SAME one line too",
      continueLines.size === 1 && continueLines.has("invite.invalid"),
      [...continueLines].join(","),
    );
    check("…still not a member", !(await isMember(pg, outsider, L.org)));

    // --- [9] The last admin comes back -------------------------------------------
    console.log("\n[9] The list's last admin left and comes back by link");
    const lastAdmin = await makeUser(pg, "lastadmin", "Last Admin");
    const helper = await makeUser(pg, "helper", "Helper");
    const Q = await makeListOrg(pg, lastAdmin, "Q");
    const helperRole = (await one<{ id: string }>(
      pg,
      "insert into public.roles (organization_id, name, is_admin) values ($1, 'Helper', false) returning id",
      [Q.org],
    )).id;
    await pg.query(
      "insert into public.role_permissions (role_id, permission_id) select $1, id from public.permissions where key = 'members.manage'",
      [helperRole],
    );
    const helperM = await addMembership(pg, helper, Q.org);
    await roleInsertAs(pg, lastAdmin, helperM, helperRole, Q.org);
    await pg.query("update public.memberships set deleted_at = now() where user_id = $1 and organization_id = $2", [lastAdmin, Q.org]);
    const qCode = await createLink(pg, helper, Q);
    const back = await joinInviteCore(clientAs(pg, "authenticated", lastAdmin), qCode);
    check(
      "refused: the clear 'last manager' line",
      !back.ok && !back.notAuthenticated && joinErrorKey(back.code) === "invite.errorReturningLastAdmin",
      JSON.stringify(back),
    );
    check("nothing saved: still out, link unused", !(await isMember(pg, lastAdmin, Q.org)) && (await uses(pg, qCode)) === 0);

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
