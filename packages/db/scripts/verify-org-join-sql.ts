/**
 * Verification harness — joining a business by link (migration
 * 20261216000001, ARCHITECTURE.md #68). SQL only: needs a Postgres with the
 * Supabase roles and `auth` schema, every migration applied from zero.
 * `scripts/local-pg/run.sh` builds exactly that in a throwaway Docker
 * container, runs this file, and deletes the container:
 *
 *   pnpm --filter @platform/db verify:org-join-sql
 *
 * Every "as a user" step runs the way PostgREST runs an API call: its own
 * transaction, `set local role authenticated` (or `anon`), and the user's JWT
 * claims, so auth.uid() is that user. Fixtures are written by the connecting
 * role (the tables' owner).
 *
 * Env: SUPABASE_DB_URL. Refuses any non-local host (db-guard), because it WRITES.
 */
import { randomUUID } from "node:crypto";
import { Client } from "pg";

import { ESCAPE_HATCH_VAR, LOCAL_DB_URL, evaluateTargets } from "./db-guard";

const DB_URL = process.env.SUPABASE_DB_URL ?? LOCAL_DB_URL;

const verdict = evaluateTargets(
  [{ variable: "SUPABASE_DB_URL", value: DB_URL }],
  process.env[ESCAPE_HATCH_VAR],
);
if (!verdict.allowed) {
  console.error(`\n✗ REFUSING TO RUN verify-org-join-sql.ts — it WRITES.\n  ${verdict.reason}\n`);
  process.exit(1);
}

const PREFIX = "OrgJoinSql Test";
const EMAIL_DOMAIN = "@orgjoin.test";
/** The one phone-only staff address this harness creates (and deletes). */
const STAFF_EMAIL = "972500000199@staff.binael.co";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${label}${ok || !detail ? "" : ` — ${detail}`}`);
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

async function makeUser(pg: Client, key: string, displayName: string, opts: { email?: string; phone?: string } = {}): Promise<string> {
  const id = randomUUID();
  const email = opts.email ?? `${key}${EMAIL_DOMAIN}`;
  const meta = opts.phone ? { cortex_staff_phone: opts.phone } : {};
  await pg.query("insert into auth.users (id, email, raw_app_meta_data) values ($1, $2, $3)", [id, email, JSON.stringify(meta)]);
  await pg.query("insert into public.users (id, email, display_name) values ($1, $2, $3)", [id, email, displayName]);
  return id;
}

async function addMembership(pg: Client, userId: string, orgId: string): Promise<string> {
  return (await one<{ id: string }>(
    pg,
    "insert into public.memberships (user_id, organization_id) values ($1, $2) returning id",
    [userId, orgId],
  )).id;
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

interface Org {
  org: string;
  adminRole: string;
  memberRole: string;
}

/** An org as the app builds it: Admin + Member roles, the owner as Admin. */
async function makeOrg(pg: Client, ownerId: string, name: string, kind = "general"): Promise<Org> {
  // A personal space names its owner (20261215000009).
  const org = (await one<{ id: string }>(
    pg,
    "insert into public.organizations (name, kind, personal_owner_id) values ($1, $2, $3) returning id",
    [`${PREFIX} — ${name}`, kind, kind === "personal" ? ownerId : null],
  )).id;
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
  const m = await addMembership(pg, ownerId, org);
  await pg.query("insert into public.membership_roles (membership_id, role_id, organization_id) values ($1,$2,$3)", [
    m,
    adminRole,
    org,
  ]);
  return { org, adminRole, memberRole };
}

async function addMember(pg: Client, o: Org, ownerId: string, userId: string, roleId = o.memberRole): Promise<string> {
  const m = await addMembership(pg, userId, o.org);
  await roleInsertAs(pg, ownerId, m, roleId, o.org);
  return m;
}

const createLink = (pg: Client, u: string, org: string) =>
  asUser(pg, u, "select public.create_org_join_link($1) as code", [org]);
const getLink = (pg: Client, u: string, org: string) => asUser(pg, u, "select * from public.get_org_join_link($1)", [org]);
const revokeLink = (pg: Client, u: string, org: string) => asUser(pg, u, "select public.revoke_org_join_link($1)", [org]);
const preview = (pg: Client, code: string) => as(pg, "anon", null, "select * from public.get_public_org_invite($1)", [code]);
const request = (pg: Client, u: string, code: string) => asUser(pg, u, "select * from public.request_org_join($1)", [code]);
const listReq = (pg: Client, u: string, org: string) => asUser(pg, u, "select * from public.list_org_join_requests($1)", [org]);
const approve = (pg: Client, u: string, id: string) => asUser(pg, u, "select public.approve_org_join_request($1)", [id]);
const reject = (pg: Client, u: string, id: string) => asUser(pg, u, "select public.reject_org_join_request($1)", [id]);

function codeOf(r: AsResult): string {
  if (r.error) throw new Error(`create_org_join_link failed: ${r.error.message}`);
  return r.rows[0]?.code as string;
}
const errIs = (r: AsResult, text: string) => r.error !== null && r.error.message.includes(text);
const fmt = (r: AsResult) => (r.error ? `error=${r.error.message}` : `rows=${JSON.stringify(r.rows)}`);

async function isActiveMember(pg: Client, userId: string, org: string): Promise<boolean> {
  const r = await pg.query(
    "select 1 from public.memberships where user_id = $1 and organization_id = $2 and deleted_at is null",
    [userId, org],
  );
  return (r.rowCount ?? 0) > 0;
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
async function requestRows(pg: Client, userId: string, org: string): Promise<Array<{ id: string; status: string }>> {
  const r = await pg.query("select id, status from public.org_join_requests where user_id = $1 and org_id = $2", [userId, org]);
  return r.rows as Array<{ id: string; status: string }>;
}

async function cleanup(pg: Client): Promise<void> {
  await pg.query("delete from public.organizations where name like $1 and parent_id is not null", [`${PREFIX}%`]);
  await pg.query("delete from public.organizations where name like $1", [`${PREFIX}%`]);
  // Only this harness's own people: its test domain and its ONE phone-style
  // address — never any other staff account (review of #68).
  await pg.query("delete from public.users where email like $1 or email = $2", [`%${EMAIL_DOMAIN}`, STAFF_EMAIL]);
  await pg.query("delete from auth.users where email like $1 or email = $2", [`%${EMAIL_DOMAIN}`, STAFF_EMAIL]);
}

async function main(): Promise<void> {
  const pg = new Client({ connectionString: DB_URL });
  await pg.connect();

  try {
    await cleanup(pg);

    // --- Fixtures ------------------------------------------------------------
    const ownerA = await makeUser(pg, "ownera", "Owner A");
    const ownerB = await makeUser(pg, "ownerb", "Owner B");
    const plainA = await makeUser(pg, "plaina", "Plain A");
    const mgrA = await makeUser(pg, "mgra", "Manager A (not admin)");
    const n1 = await makeUser(pg, "n1", "Newcomer One", { phone: "972501112233" });
    const n2 = await makeUser(pg, "n2", "Newcomer Two");
    const n3 = await makeUser(pg, "n3", "Newcomer Three");
    const n4 = await makeUser(pg, "n4", "Newcomer Four");
    const staff = await makeUser(pg, "staff", "Phone Worker", { email: STAFF_EMAIL });

    const A = await makeOrg(pg, ownerA, "Restaurant A");
    const B = await makeOrg(pg, ownerB, "Restaurant B");
    const L = await makeOrg(pg, ownerA, "A list", "shopping_list");
    await addMember(pg, A, ownerA, plainA);
    // A non-admin manager role: holds members.manage, not "Member".
    const mgrRole = (await one<{ id: string }>(
      pg,
      "insert into public.roles (organization_id, name, is_admin) values ($1, 'Manager', false) returning id",
      [A.org],
    )).id;
    await pg.query(
      "insert into public.role_permissions (role_id, permission_id) select $1, id from public.permissions where key = 'members.manage'",
      [mgrRole],
    );
    await addMember(pg, A, ownerA, mgrA, mgrRole);
    console.log(`Seeded "${PREFIX}": businesses A, B, list org L and their people.`);

    // --- [1] The manager's link ------------------------------------------------
    console.log("\n[1] Creating the business link");
    check("plain member cannot create a link", errIs(await createLink(pg, plainA, A.org), "join_not_allowed"));
    check("manager of B cannot create a link for A", errIs(await createLink(pg, ownerB, A.org), "join_not_allowed"));
    check("not for a shopping-list org", errIs(await createLink(pg, ownerA, L.org), "join_org_not_business"));
    const anonCreate = await as(pg, "anon", null, "select public.create_org_join_link($1)", [A.org]);
    check("anon cannot call create_org_join_link", anonCreate.error !== null, fmt(anonCreate));
    const code1 = codeOf(await createLink(pg, ownerA, A.org));
    check("owner of A gets a 32-character code", /^[A-Za-z0-9_-]{32}$/.test(code1), code1);
    const g1 = await getLink(pg, ownerA, A.org);
    check("the owner reads the same code back", g1.rows[0]?.code === code1, fmt(g1));
    check("plain member cannot read the link", errIs(await getLink(pg, plainA, A.org), "join_not_allowed"));
    check("manager of B cannot read A's link", errIs(await getLink(pg, ownerB, A.org), "join_not_allowed"));
    const shape = await one<{ expires_at: string; purpose: string; definition_id: string | null }>(
      pg,
      "select expires_at::text, purpose, definition_id from public.invite_links where code = $1",
      [code1],
    );
    check("the link never expires on its own", shape.expires_at === "infinity" && shape.purpose === "org_join" && shape.definition_id === null, JSON.stringify(shape));

    // --- [2] The public page ----------------------------------------------------
    console.log("\n[2] The public preview");
    const p1 = await preview(pg, code1);
    check(
      "anon sees the business and inviter names",
      p1.rows[0]?.is_valid === true && p1.rows[0]?.org_name === `${PREFIX} — Restaurant A` && p1.rows[0]?.inviter_name === "Owner A",
      fmt(p1),
    );
    const pBad = await preview(pg, "A".repeat(32));
    check("an unknown code looks invalid", pBad.rows[0]?.is_valid === false && pBad.rows[0]?.org_name === null, fmt(pBad));
    const old = await as(pg, "anon", null, "select * from public.get_public_invite($1)", [code1]);
    check("the shopping preview refuses a business link", old.rows[0]?.is_valid === false, fmt(old));
    check(
      "join_invite_link refuses a business link (no direct join)",
      errIs(await asUser(pg, n1, "select * from public.join_invite_link($1)", [code1]), "invite_invalid"),
    );
    check(
      "open_invite_as_member refuses a business link",
      errIs(await asUser(pg, n1, "select * from public.open_invite_as_member($1)", [code1]), "invite_invalid"),
    );

    // --- [3] A request gives nothing ----------------------------------------
    console.log("\n[3] A request is not a membership");
    const r1 = await request(pg, n1, code1);
    check("newcomer's tap → pending", r1.rows[0]?.status === "pending" && r1.rows[0]?.org_id === null, fmt(r1));
    check("…and NOT a member", !(await isActiveMember(pg, n1, A.org)));
    const seeOrg = await asUser(pg, n1, "select id from public.organizations where id = $1", [A.org]);
    check("…cannot read the business under RLS", !seeOrg.error && seeOrg.rows.length === 0, fmt(seeOrg));
    const memberFn = await asUser(pg, n1, "select private.auth_user_is_member_of($1) as m", [A.org]);
    check("…auth_user_is_member_of is false", memberFn.rows[0]?.m === false || memberFn.error !== null, fmt(memberFn));
    const seeRoles = await asUser(pg, n1, "select id from public.roles where organization_id = $1", [A.org]);
    check("…cannot read the business's roles", !seeRoles.error && seeRoles.rows.length === 0, fmt(seeRoles));
    const r1b = await request(pg, n1, code1);
    check("a second tap → still pending", r1b.rows[0]?.status === "pending", fmt(r1b));
    check("…and still ONE request row", (await requestRows(pg, n1, A.org)).length === 1);
    const direct = await asUser(pg, n1, "select * from public.org_join_requests");
    check("no client reads org_join_requests directly", direct.error !== null, fmt(direct));
    const directIns = await asUser(pg, n1, "insert into public.org_join_requests (org_id, user_id, status) values ($1, $2, 'approved')", [A.org, n1]);
    check("no client writes org_join_requests directly", directIns.error !== null, fmt(directIns));
    const directLink = await asUser(pg, n1, "select code from public.invite_links");
    check("no client reads invite_links directly", directLink.error !== null, fmt(directLink));

    // --- [4] Who sees the requests -------------------------------------------
    console.log("\n[4] The manager's list");
    const lA = await listReq(pg, ownerA, A.org);
    const row = lA.rows.find((r) => r.user_id === n1);
    check(
      "owner of A sees the request with name, email and phone",
      !!row && row.display_name === "Newcomer One" && row.email === `n1${EMAIL_DOMAIN}` && row.phone === "972501112233",
      fmt(lA),
    );
    const reqId = String(row?.id);
    check("plain member cannot list the requests", errIs(await listReq(pg, plainA, A.org), "join_not_allowed"));
    check("manager of B cannot list A's requests", errIs(await listReq(pg, ownerB, A.org), "join_not_allowed"));
    check("the newcomer cannot list them", errIs(await listReq(pg, n1, A.org), "join_not_allowed"));
    const lMgr = await listReq(pg, mgrA, A.org);
    const mgrRow = lMgr.rows.find((r) => r.user_id === n1);
    check(
      "a non-admin manager sees the request, without email or phone (#60's rule)",
      !!mgrRow && mgrRow.email === null && mgrRow.phone === null && mgrRow.display_name === "Newcomer One",
      fmt(lMgr),
    );

    // --- [5] Who may approve ----------------------------------------------------
    console.log("\n[5] Approving");
    check("plain member cannot approve", errIs(await approve(pg, plainA, reqId), "join_request_not_found"));
    check("manager of B cannot approve A's request", errIs(await approve(pg, ownerB, reqId), "join_request_not_found"));
    check("the newcomer cannot approve their own request", errIs(await approve(pg, n1, reqId), "join_request_not_found"));
    check("plain member cannot reject", errIs(await reject(pg, plainA, reqId), "join_request_not_found"));
    check("manager of B cannot reject", errIs(await reject(pg, ownerB, reqId), "join_request_not_found"));
    check("still not a member after all those", !(await isActiveMember(pg, n1, A.org)));
    // A non-admin manager who does not hold "Member" may not confer it — the
    // same refusal as a manual add (role guard). Nothing must be saved.
    const mgrApprove = await approve(pg, mgrA, reqId);
    check("a manager who may not confer the role is refused by the role guard", errIs(mgrApprove, "Not allowed to assign"), fmt(mgrApprove));
    check("…nothing saved: not a member, request still pending", !(await isActiveMember(pg, n1, A.org)) && (await requestRows(pg, n1, A.org))[0]?.status === "pending");

    const ok = await approve(pg, ownerA, reqId);
    check("owner of A approves", ok.error === null, fmt(ok));
    check("…now a member of A", await isActiveMember(pg, n1, A.org));
    const roles = await rolesOf(pg, n1, A.org);
    check(
      "…with exactly the plain Member role (no admin, not Manager)",
      roles.length === 1 && roles[0]?.name === "Member" && roles[0]?.is_admin === false,
      JSON.stringify(roles),
    );
    check("…the request is marked approved", (await requestRows(pg, n1, A.org))[0]?.status === "approved");
    check("approving twice → not pending", errIs(await approve(pg, ownerA, reqId), "join_request_not_pending"));
    const again = await request(pg, n1, code1);
    check("a member's tap → 'member' with the org (goes straight in)", again.rows[0]?.status === "member" && again.rows[0]?.org_id === A.org, fmt(again));
    check("…approved row untouched", (await requestRows(pg, n1, A.org))[0]?.status === "approved");
    const lAfter = await listReq(pg, ownerA, A.org);
    check("the approved request leaves the list", !lAfter.rows.some((r) => r.user_id === n1), fmt(lAfter));

    // --- [6] Rejecting ------------------------------------------------------------
    console.log("\n[6] Rejecting");
    await request(pg, n2, code1);
    const n2Id = (await requestRows(pg, n2, A.org))[0]?.id as string;
    const rj = await reject(pg, ownerA, n2Id);
    check("owner rejects", rj.error === null, fmt(rj));
    check("…no membership", !(await isActiveMember(pg, n2, A.org)));
    check("…cannot approve a rejected request", errIs(await approve(pg, ownerA, n2Id), "join_request_not_pending"));
    const n2again = await request(pg, n2, code1);
    check("a new tap on the SAME link after rejection → 'declined', nothing new", n2again.rows[0]?.status === "declined", fmt(n2again));
    const n2rows = await requestRows(pg, n2, A.org);
    check("…still ONE row, still rejected", n2rows.length === 1 && n2rows[0]?.status === "rejected", JSON.stringify(n2rows));
    check("…the manager's list does not show it", !(await listReq(pg, ownerA, A.org)).rows.some((r) => r.user_id === n2));
    check("…and still no membership", !(await isActiveMember(pg, n2, A.org)));

    // --- [7] Phone-only staff -------------------------------------------------------
    console.log("\n[7] A phone-only staff account");
    const st = await request(pg, staff, code1);
    check("refused with join_staff_account", errIs(st, "join_staff_account"), fmt(st));
    check("…no request row", (await requestRows(pg, staff, A.org)).length === 0);
    // A staff account that is a member of ANOTHER business is not the issue —
    // an ordinary account that is already in B may ask to join A.
    await addMember(pg, B, ownerB, n3);
    const cross = await request(pg, n3, code1);
    check("someone already in business B may ask to join A", cross.rows[0]?.status === "pending", fmt(cross));

    // --- [8] Cancelling the link --------------------------------------------------
    console.log("\n[8] Cancelling and replacing the link");
    check("plain member cannot cancel", errIs(await revokeLink(pg, plainA, A.org), "join_not_allowed"));
    check("manager of B cannot cancel A's link", errIs(await revokeLink(pg, ownerB, A.org), "join_not_allowed"));
    check("(the link still works)", (await preview(pg, code1)).rows[0]?.is_valid === true);
    check("owner cancels", (await revokeLink(pg, ownerA, A.org)).error === null);
    check("…preview says invalid", (await preview(pg, code1)).rows[0]?.is_valid === false);
    check("…a tap → join_invalid", errIs(await request(pg, n4, code1), "join_invalid"));
    check("…no request was made", (await requestRows(pg, n4, A.org)).length === 0);
    check("…the owner reads no open link", (await getLink(pg, ownerA, A.org)).rows.length === 0);
    const n3Pending = (await requestRows(pg, n3, A.org))[0];
    check("…a request made before the cancel still waits for the manager", n3Pending?.status === "pending");
    const memberAfterRevoke = await request(pg, n1, code1);
    check("…a member's tap still goes in", memberAfterRevoke.rows[0]?.status === "member", fmt(memberAfterRevoke));

    const code2 = codeOf(await createLink(pg, ownerA, A.org));
    const code3 = codeOf(await createLink(pg, ownerA, A.org));
    check("a new link replaces the previous one", (await preview(pg, code2)).rows[0]?.is_valid === false && (await preview(pg, code3)).rows[0]?.is_valid === true);
    const n2new = await request(pg, n2, code3);
    check("after rejection, a tap on a NEW link → pending again (one row)", n2new.rows[0]?.status === "pending" && (await requestRows(pg, n2, A.org)).length === 1, fmt(n2new));
    await reject(pg, ownerA, (await requestRows(pg, n2, A.org))[0]?.id as string);
    // Rejected AFTER a new link was made: the rejection holds on the link open now.
    const n6 = await makeUser(pg, "n6", "Newcomer Six");
    await request(pg, n6, code3);
    const code3b = codeOf(await createLink(pg, ownerA, A.org));
    await reject(pg, ownerA, (await requestRows(pg, n6, A.org))[0]?.id as string);
    const n6tap = await request(pg, n6, code3b);
    check("rejected after a rotation → 'declined' on the current link too", n6tap.rows[0]?.status === "declined", fmt(n6tap));
    const open = await one<{ n: string }>(
      pg,
      "select count(*)::text as n from public.invite_links where org_id = $1 and purpose = 'org_join' and revoked_at is null",
      [A.org],
    );
    check("…only ONE open link in the org", open.n === "1", open.n);
    const dupIns = await pg
      .query("insert into public.invite_links (org_id, created_by, purpose, expires_at) values ($1, $2, 'org_join', 'infinity')", [A.org, ownerA])
      .then(() => null, (e: Error) => e.message);
    check("…the database itself refuses a second open one", dupIns !== null && /invite_links_one_open_org_join/.test(dupIns), String(dupIns));
    const badShape = await pg
      .query(
        "insert into public.invite_links (org_id, created_by, purpose) values ($1, $2, 'tool')",
        [A.org, ownerA],
      )
      .then(() => null, (e: Error) => e.message);
    check("a tool link without a tool is refused by the shape check", badShape !== null && /invite_links_purpose_shape/.test(badShape), String(badShape));

    // --- [9] Inviter loses the right ------------------------------------------------
    console.log("\n[9] Inviter without the right");
    const codeMgr = codeOf(await createLink(pg, mgrA, A.org));
    check("a non-admin manager may create the link", /^[A-Za-z0-9_-]{32}$/.test(codeMgr));
    await pg.query("delete from public.role_permissions where role_id = $1", [mgrRole]);
    check("…after losing members.manage, the link reads invalid", (await preview(pg, codeMgr)).rows[0]?.is_valid === false);
    check("…and a tap → join_invalid", errIs(await request(pg, n4, codeMgr), "join_invalid"));

    // --- [10] Coming back after being removed --------------------------------------
    console.log("\n[10] A removed member asks again");
    const code4 = codeOf(await createLink(pg, ownerA, A.org));
    const rm = await asUser(pg, ownerA, "select public.remove_org_member($1, $2)", [A.org, n1]);
    check("owner removes N1", rm.error === null, fmt(rm));
    check("…N1 no longer a member", !(await isActiveMember(pg, n1, A.org)));
    const back = await request(pg, n1, code4);
    check("N1's tap → pending (not straight back in)", back.rows[0]?.status === "pending" && !(await isActiveMember(pg, n1, A.org)), fmt(back));
    const backId = (await requestRows(pg, n1, A.org))[0]?.id as string;
    check("owner approves the return", (await approve(pg, ownerA, backId)).error === null);
    const backRoles = await rolesOf(pg, n1, A.org);
    check(
      "…a member again, Member role only",
      (await isActiveMember(pg, n1, A.org)) && backRoles.length === 1 && backRoles[0]?.name === "Member",
      JSON.stringify(backRoles),
    );

    // --- [11] Not a business ---------------------------------------------------------
    console.log("\n[11] Only a business");
    const tampered = await pg
      .query("insert into public.invite_links (org_id, created_by, purpose, expires_at) values ($1, $2, 'org_join', 'infinity') returning code", [L.org, ownerA])
      .then((r) => (r.rows[0] as { code: string }).code);
    check("a join link planted on a list org reads invalid", (await preview(pg, tampered)).rows[0]?.is_valid === false);
    check("…and a tap → join_invalid", errIs(await request(pg, n4, tampered), "join_invalid"));
    await pg.query("update public.organizations set deleted_at = now() where id = $1", [B.org]);
    const hidden = await createLink(pg, ownerB, B.org);
    check("a hidden business gets no link", errIs(hidden, "join_not_allowed") || errIs(hidden, "join_org_not_business"), fmt(hidden));
    await pg.query("update public.organizations set deleted_at = null where id = $1", [B.org]);

    const P = await makeOrg(pg, n4, "Personal of N4", "personal");
    check("not for a personal space", errIs(await createLink(pg, n4, P.org), "join_org_not_business"));

    // --- [11b] The old invite functions on a business link -----------------------
    console.log("\n[11b] Old invite functions on a business link");
    const linkId = (await one<{ id: string }>(pg, "select id from public.invite_links where code = $1", [code4])).id;
    const byIdOther = await asUser(pg, ownerB, "select public.revoke_invite_link_by_id($1)", [linkId]);
    check("manager of B cannot cancel A's business link by id", byIdOther.error !== null, fmt(byIdOther));
    check("…still valid", (await preview(pg, code4)).rows[0]?.is_valid === true);
    const oldRevoke = await asUser(pg, plainA, "select public.revoke_invite_link($1)", [code4]);
    check("plain member cannot cancel it with revoke_invite_link", oldRevoke.error !== null, fmt(oldRevoke));
    check("…still valid", (await preview(pg, code4)).rows[0]?.is_valid === true);

    // --- [11c] A request left pending by a manual add ----------------------------------
    console.log("\n[11c] Added by hand while waiting");
    const n5 = await makeUser(pg, "n5", "Newcomer Five");
    check("N5 asks", (await request(pg, n5, code4)).rows[0]?.status === "pending");
    await addMember(pg, A, ownerA, n5);
    check("the list hides a request of someone already in", !(await listReq(pg, ownerA, A.org)).rows.some((r) => r.user_id === n5));
    const n5tap = await request(pg, n5, code4);
    check("N5's next tap → 'member'", n5tap.rows[0]?.status === "member", fmt(n5tap));
    check("…and the stale request is closed (approved)", (await requestRows(pg, n5, A.org))[0]?.status === "approved");
    await asUser(pg, ownerA, "select public.remove_org_member($1, $2)", [A.org, n5]);
    check("removed later: the old request does NOT come back", !(await listReq(pg, ownerA, A.org)).rows.some((r) => r.user_id === n5));

    // --- [11d] A returning former admin ---------------------------------------------------
    console.log("\n[11d] A former admin asks to come back");
    const exAdmin = await makeUser(pg, "exadmin", "Ex Admin");
    const C = await makeOrg(pg, ownerB, "Restaurant C");
    const exM = await addMember(pg, C, ownerB, exAdmin, C.adminRole);
    await pg.query("update public.memberships set deleted_at = now() where id = $1", [exM]);
    const codeC = codeOf(await createLink(pg, ownerB, C.org));
    check("ex-admin's tap → pending", (await request(pg, exAdmin, codeC)).rows[0]?.status === "pending");
    const exReq = (await requestRows(pg, exAdmin, C.org))[0]?.id as string;
    check("owner approves (another admin exists)", (await approve(pg, ownerB, exReq)).error === null);
    const exRoles = await rolesOf(pg, exAdmin, C.org);
    check("…back as Member only — the old Admin role is gone", exRoles.length === 1 && exRoles[0]?.name === "Member" && !exRoles[0]?.is_admin, JSON.stringify(exRoles));

    // --- [11e] No "Member" role: nothing is added --------------------------------------
    console.log("\n[11e] An org without a Member role");
    const D = await makeOrg(pg, ownerB, "Restaurant D");
    await pg.query("update public.roles set name = 'Staff' where id = $1", [D.memberRole]);
    const codeD = codeOf(await createLink(pg, ownerB, D.org));
    await request(pg, n4, codeD);
    const dReq = (await requestRows(pg, n4, D.org))[0]?.id as string;
    check("approval refused with join_no_member_role", errIs(await approve(pg, ownerB, dReq), "join_no_member_role"));
    check("…not a member", !(await isActiveMember(pg, n4, D.org)));

    // --- [12] At most 100 waiting -----------------------------------------------------
    console.log("\n[12] The waiting-request cap");
    const codeB = codeOf(await createLink(pg, ownerB, B.org));
    const fill: string[] = [];
    for (let i = 0; i < 100; i++) fill.push(await makeUser(pg, `fill${i}`, `Fill ${i}`));
    await pg.query(
      "insert into public.org_join_requests (org_id, user_id) select $1, unnest($2::uuid[])",
      [B.org, fill],
    );
    check("the 101st request is refused", errIs(await request(pg, n4, codeB), "join_too_many_pending"));
    check("…but someone already waiting still gets 'pending'", (await request(pg, fill[0] as string, codeB)).rows[0]?.status === "pending");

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
