/**
 * Verification harness for "only the list org's manager renames or deletes a
 * shopping list" (migration 20261210000001_shopping_lists_manager_only_writes).
 *
 * The migration adds `private.auth_user_has_permission(org_id, 'members.manage')`
 * to the UPDATE and DELETE policies of `shopping_lists`. Items are untouched.
 *
 * Fixtures mirror a real list: ONE root org holding ONE list; the OWNER holds the
 * org's is_admin "Admin" role (as createOrganizationForCurrentUser gives it), the
 * MEMBER holds the plain "Member" role with NO permissions (as an invited person
 * will), and an OUTSIDER belongs to a different org only.
 *
 * Everything runs as each user over the anon key (RLS applies) — never by calling
 * the helpers directly. Every "refused" result is confirmed by a service read-back.
 *
 *   A. member: can READ the list (positive control), but RENAME and DELETE of the
 *      list row affect zero rows.
 *   B. member: add, check, edit, delete an item and "clear bought" — all work.
 *   C. outsider: sees nothing (list, items) and changes nothing.
 *   D. key-liveness: a role bound to members.manage, attached to the member, lets
 *      them rename; detaching it shuts them out again. Proves the gate is driven
 *      by the permission, not by something incidental.
 *   E. owner: rename works, delete works, and the items go with the list.
 *
 * NON-VACUITY: run this WITHOUT the migration and it MUST FAIL on A (the member
 * can rename and delete today). If A passes without the migration, the harness
 * is not testing anything.
 *
 * Role assignment obeys the escalation guard (20260717000003): the org's FIRST
 * assignment (the owner's Admin role) is bootstrap-exempt and goes in via the
 * service key; LATER ones run over pg with the OWNER's JWT claims, the same
 * honest-actor approach as verify-candidates-gate.ts.
 *
 * Env (LOCAL stack only — db-guard refuses anything else):
 *   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
 *   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<sb_publishable_… from `supabase status`>
 *   SUPABASE_SECRET_KEY=<sb_secret_… from `supabase status`>
 *   SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
 *
 * Run:  pnpm --filter @platform/db run verify:shopping-list-manager
 */
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import dotenv from "dotenv";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";

import { assertLocalDatabase } from "./db-guard";

// FIRST statement: refuse to run against a non-local database. This script WRITES.
assertLocalDatabase("verify-shopping-list-manager.ts");

const rootEnv = resolve(process.cwd(), "../../.env");
dotenv.config({ path: existsSync(rootEnv) ? rootEnv : undefined });

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SECRET = process.env.SUPABASE_SECRET_KEY;
const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if (!URL || !ANON || !SECRET) throw new Error("Missing Supabase env");

const TEMP_PASSWORD = "Test-123456";
const PREFIX = "ShopManager Test"; // tags orgs and rows so cleanup is targeted
const LIST_NAME = `${PREFIX} list`;
const EMAILS = {
  owner: "sm-owner@shopmanager.test",
  member: "sm-member@shopmanager.test",
  outsider: "sm-outsider@shopmanager.test",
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

async function signInClient(email: string): Promise<SupabaseClient> {
  const client = createClient(URL!, ANON!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password: TEMP_PASSWORD });
  if (error) throw new Error(`sign in ${email}: ${error.message}`);
  return client;
}

async function makeOrg(admin: SupabaseClient, name: string): Promise<string> {
  const res = await admin
    .from("organizations")
    .insert({ name: `${PREFIX} — ${name}` })
    .select("id")
    .single();
  if (res.error || !res.data) throw new Error(`create org ${name}: ${res.error?.message}`);
  return (res.data as { id: string }).id;
}

async function makeUser(admin: SupabaseClient, email: string): Promise<string> {
  const created = await admin.auth.admin.createUser({
    email,
    password: TEMP_PASSWORD,
    email_confirm: true,
  });
  if (created.error || !created.data.user) throw new Error(`create ${email}: ${created.error?.message}`);
  const userId = created.data.user.id;
  const prof = await admin
    .from("users")
    .insert({ id: userId, email: created.data.user.email ?? email, display_name: email });
  if (prof.error) throw new Error(`profile ${email}: ${prof.error.message}`);
  return userId;
}

async function addMembership(admin: SupabaseClient, userId: string, orgId: string): Promise<string> {
  const res = await admin
    .from("memberships")
    .insert({ user_id: userId, organization_id: orgId })
    .select("id")
    .single();
  if (res.error || !res.data) throw new Error(`membership: ${res.error?.message}`);
  return (res.data as { id: string }).id;
}

async function makeRole(admin: SupabaseClient, orgId: string, name: string, isAdmin: boolean): Promise<string> {
  const res = await admin
    .from("roles")
    .insert({ organization_id: orgId, name, is_admin: isAdmin })
    .select("id")
    .single();
  if (res.error || !res.data) throw new Error(`create role ${name}: ${res.error?.message}`);
  return (res.data as { id: string }).id;
}

/** The org's FIRST role assignment — bootstrap-exempt, so the service key may do it. */
async function holdFirstRole(
  admin: SupabaseClient,
  membershipId: string,
  roleId: string,
  orgId: string,
): Promise<void> {
  const res = await admin
    .from("membership_roles")
    .insert({ membership_id: membershipId, role_id: roleId, organization_id: orgId });
  if (res.error) throw new Error(`hold role: ${res.error.message}`);
}

/** A later role write, with the authority of `actingUserId` (see the header). */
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
    await pg.query("set local role service_role");
    await pg.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: actingUserId }),
    ]);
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

async function cleanup(admin: SupabaseClient): Promise<void> {
  // Orgs first: org_id is ON DELETE CASCADE on lists, items, memberships, roles.
  // Lists and items reference users with NO ACTION, so they must be gone before
  // the users are deleted.
  await admin.from("organizations").delete().like("name", `${PREFIX}%`);
  const list = await admin.auth.admin.listUsers({ perPage: 1000 });
  const emails = Object.values(EMAILS);
  for (const u of list.data.users) {
    if (u.email && emails.includes(u.email)) await admin.auth.admin.deleteUser(u.id);
  }
}

/** The stored list row, read with the service key (the truth, RLS bypassed). */
async function storedList(admin: SupabaseClient, listId: string): Promise<{ name: string } | null> {
  const res = await admin.from("shopping_lists").select("name").eq("id", listId).maybeSingle();
  if (res.error) throw new Error(`read list: ${res.error.message}`);
  return (res.data as { name: string } | null) ?? null;
}

async function main(): Promise<void> {
  const admin = createClient(URL!, SECRET!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const isLocalDb = /@(localhost|127\.0\.0\.1)[:/]/.test(DB_URL);
  const pg = new Client({ connectionString: DB_URL, ssl: isLocalDb ? undefined : true });
  await pg.connect();

  try {
    await cleanup(admin);

    // --- Fixtures -----------------------------------------------------------
    const listOrg = await makeOrg(admin, "list org");
    const otherOrg = await makeOrg(admin, "outsider org");
    const ownerId = await makeUser(admin, EMAILS.owner);
    const memberId = await makeUser(admin, EMAILS.member);
    const outsiderId = await makeUser(admin, EMAILS.outsider);

    const ownerMembership = await addMembership(admin, ownerId, listOrg);
    const memberMembership = await addMembership(admin, memberId, listOrg);
    const outsiderMembership = await addMembership(admin, outsiderId, otherOrg);

    const adminRole = await makeRole(admin, listOrg, "Admin", true);
    const memberRole = await makeRole(admin, listOrg, "Member", false);
    await holdFirstRole(admin, ownerMembership, adminRole, listOrg);
    await roleWriteAs(pg, "insert", ownerId, memberMembership, memberRole, listOrg);
    const outsiderRole = await makeRole(admin, otherOrg, "Admin", true);
    await holdFirstRole(admin, outsiderMembership, outsiderRole, otherOrg);

    const listRes = await admin
      .from("shopping_lists")
      .insert({ org_id: listOrg, owner_id: ownerId, name: LIST_NAME })
      .select("id")
      .single();
    if (listRes.error || !listRes.data) throw new Error(`create list: ${listRes.error?.message}`);
    const listId = (listRes.data as { id: string }).id;

    const ownerItemRes = await admin
      .from("shopping_list_items")
      .insert({ org_id: listOrg, owner_id: ownerId, list_id: listId, name: "owner milk" })
      .select("id")
      .single();
    if (ownerItemRes.error || !ownerItemRes.data) throw new Error(`create item: ${ownerItemRes.error?.message}`);
    const ownerItemId = (ownerItemRes.data as { id: string }).id;

    console.log(`\nSeeded "${PREFIX}": a list org (owner=Admin, member=Member), an outsider org, one list, one item.`);

    const owner = await signInClient(EMAILS.owner);
    const member = await signInClient(EMAILS.member);
    const outsider = await signInClient(EMAILS.outsider);

    // --- [A] member cannot rename or delete the list ------------------------
    console.log("\n[A] member — reads the list, but cannot rename or delete it");
    const aRead = await member.from("shopping_lists").select("id").eq("id", listId);
    check("A: member CAN read the list (positive control)", (aRead.data ?? []).length === 1, aRead.error?.message ?? "");

    const aRen = await member.from("shopping_lists").update({ name: "member renamed" }).eq("id", listId).select("id");
    const afterRen = await storedList(admin, listId);
    check(
      "A: member RENAME affects zero rows",
      (aRen.data ?? []).length === 0 && afterRen?.name === LIST_NAME,
      `rows=${(aRen.data ?? []).length}, stored=${JSON.stringify(afterRen?.name)}, error=${JSON.stringify(aRen.error?.message ?? null)}`,
    );

    const aDel = await member.from("shopping_lists").delete().eq("id", listId).select("id");
    const afterDel = await storedList(admin, listId);
    check(
      "A: member DELETE affects zero rows (list still there)",
      (aDel.data ?? []).length === 0 && afterDel !== null,
      `rows=${(aDel.data ?? []).length}, present=${afterDel !== null}, error=${JSON.stringify(aDel.error?.message ?? null)}`,
    );

    // --- [B] member still works the items -----------------------------------
    console.log("\n[B] member — adds, checks, edits and deletes items");
    const bAdd = await member
      .from("shopping_list_items")
      .insert({ org_id: listOrg, owner_id: memberId, list_id: listId, name: "member bread" })
      .select("id")
      .single();
    check("B: member ADDS an item", !bAdd.error && !!bAdd.data, bAdd.error?.message ?? "");
    const memberItemId = (bAdd.data as { id: string } | null)?.id ?? "";

    const bCheck = await member
      .from("shopping_list_items")
      .update({ checked: true, updated_at: new Date().toISOString() })
      .eq("id", ownerItemId)
      .select("id");
    check("B: member CHECKS an item (the owner's)", (bCheck.data ?? []).length === 1, bCheck.error?.message ?? "");

    const bEdit = await member
      .from("shopping_list_items")
      .update({ name: "member bread 2", quantity: "2", updated_at: new Date().toISOString() })
      .eq("id", memberItemId)
      .select("id");
    check("B: member EDITS an item", (bEdit.data ?? []).length === 1, bEdit.error?.message ?? "");

    const bDel = await member.from("shopping_list_items").delete().eq("id", memberItemId).select("id");
    check("B: member DELETES an item", (bDel.data ?? []).length === 1, bDel.error?.message ?? "");

    // "Clear bought" = one DELETE … WHERE list_id AND checked (the owner's item is checked).
    const bClear = await member
      .from("shopping_list_items")
      .delete()
      .eq("list_id", listId)
      .eq("checked", true)
      .select("id");
    check("B: member CLEARS BOUGHT items", (bClear.data ?? []).length === 1, bClear.error?.message ?? "");

    // A fresh item for the later sections (the outsider's attempts, the cascade).
    const freshRes = await admin
      .from("shopping_list_items")
      .insert({ org_id: listOrg, owner_id: ownerId, list_id: listId, name: "owner eggs" })
      .select("id")
      .single();
    if (freshRes.error || !freshRes.data) throw new Error(`fresh item: ${freshRes.error?.message}`);
    const freshItemId = (freshRes.data as { id: string }).id;

    // --- [C] outsider sees and touches nothing ------------------------------
    console.log("\n[C] outsider — sees nothing, changes nothing");
    const cList = await outsider.from("shopping_lists").select("id").eq("id", listId);
    check("C: outsider sees ZERO lists", (cList.data ?? []).length === 0, cList.error?.message ?? "");
    const cItems = await outsider.from("shopping_list_items").select("id").eq("list_id", listId);
    check("C: outsider sees ZERO items", (cItems.data ?? []).length === 0, cItems.error?.message ?? "");

    const cRen = await outsider.from("shopping_lists").update({ name: "outsider renamed" }).eq("id", listId).select("id");
    check(
      "C: outsider RENAME affects zero rows",
      (cRen.data ?? []).length === 0 && (await storedList(admin, listId))?.name === LIST_NAME,
    );
    const cDel = await outsider.from("shopping_lists").delete().eq("id", listId).select("id");
    check("C: outsider DELETE affects zero rows", (cDel.data ?? []).length === 0 && (await storedList(admin, listId)) !== null);

    const cAdd = await outsider
      .from("shopping_list_items")
      .insert({ org_id: listOrg, owner_id: outsiderId, list_id: listId, name: "outsider item" })
      .select("id");
    check(
      "C: outsider ADD item is rejected by RLS",
      cAdd.error !== null && (cAdd.error.code === "42501" || /row-level security/i.test(cAdd.error.message)),
      JSON.stringify(cAdd.error?.message ?? null),
    );
    const cUpd = await outsider.from("shopping_list_items").update({ checked: true }).eq("id", freshItemId).select("id");
    const cItemDel = await outsider.from("shopping_list_items").delete().eq("id", freshItemId).select("id");
    const freshStill = await admin.from("shopping_list_items").select("checked").eq("id", freshItemId).maybeSingle();
    check(
      "C: outsider CHECK / DELETE item affect zero rows",
      (cUpd.data ?? []).length === 0 &&
        (cItemDel.data ?? []).length === 0 &&
        (freshStill.data as { checked: boolean } | null)?.checked === false,
    );

    // --- [D] key-liveness ---------------------------------------------------
    console.log("\n[D] key-liveness — a role bound to members.manage opens rename");
    const permRes = await admin.from("permissions").select("id").eq("key", "members.manage").maybeSingle();
    const permId = (permRes.data as { id: string } | null)?.id ?? null;
    if (permRes.error || !permId) {
      check("D: permission 'members.manage' exists (precondition)", false, permRes.error?.message ?? "missing");
    } else {
      const gateRole = await makeRole(admin, listOrg, "gate-test", false);
      const rp = await admin.from("role_permissions").insert({ role_id: gateRole, permission_id: permId });
      if (rp.error) throw new Error(`link role_permissions: ${rp.error.message}`);
      await roleWriteAs(pg, "insert", ownerId, memberMembership, gateRole, listOrg);

      const dRen = await member.from("shopping_lists").update({ name: `${PREFIX} gate` }).eq("id", listId).select("id");
      check("D: with members.manage attached, member CAN rename", (dRen.data ?? []).length === 1, dRen.error?.message ?? "");

      await roleWriteAs(pg, "delete", ownerId, memberMembership, gateRole, listOrg);
      const dRen2 = await member.from("shopping_lists").update({ name: "member again" }).eq("id", listId).select("id");
      check("D: after detaching it, member RENAME affects zero rows again", (dRen2.data ?? []).length === 0);
      await admin.from("roles").delete().eq("id", gateRole);
    }

    // --- [E] owner renames and deletes --------------------------------------
    console.log("\n[E] owner (the org's Admin) — renames and deletes");
    const eRen = await owner
      .from("shopping_lists")
      .update({ name: `${PREFIX} renamed`, updated_at: new Date().toISOString() })
      .eq("id", listId)
      .select("id");
    check(
      "E: owner RENAMES the list",
      (eRen.data ?? []).length === 1 && (await storedList(admin, listId))?.name === `${PREFIX} renamed`,
      eRen.error?.message ?? "",
    );

    const eDel = await owner.from("shopping_lists").delete().eq("id", listId).eq("org_id", listOrg).select("id");
    const itemsLeft = await admin.from("shopping_list_items").select("id").eq("list_id", listId);
    check(
      "E: owner DELETES the list, and its items go with it",
      (eDel.data ?? []).length === 1 && (await storedList(admin, listId)) === null && (itemsLeft.data ?? []).length === 0,
      eDel.error?.message ?? "",
    );

    await cleanup(admin);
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
