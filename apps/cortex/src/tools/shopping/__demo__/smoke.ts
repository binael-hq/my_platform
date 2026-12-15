/**
 * Shopping logic smoke — the shopping tool's logic and intents, end to end
 * through runIntent, with no browser and no live DB (in-memory CortexDb), the
 * same harness as the inventory smoke:
 *
 *   lists (create / rename / delete, through the injected seams), items (add,
 *   edit, tick, untick, delete), the counts on "My lists", personal list types
 *   (create, a duplicate name, rename, link a list, delete), the item memory
 *   (suggestions) and "clear bought".
 *
 * Run:  pnpm --filter @platform/cortex smoke:shopping
 * Exits non-zero on any failed assertion.
 *
 * WHAT THIS DOES NOT COVER — on purpose, and why:
 *   - RLS, column grants and FK cascades. The in-memory db is a Map: it enforces
 *     nothing. Who may read a list, the (list_id, org_id) FK, "a deleted type's
 *     links go with it" live in Postgres; the browser tests with test1 cover them.
 *   - create-list-core.ts / delete-list-core.ts (the org + install + list
 *     orchestration against Supabase). The logic receives them INJECTED; here
 *     they are stand-ins that write the in-memory tables, so what is tested is
 *     the intent around them (validation, trimming, the result shape) and that
 *     the rest of the logic sees the list come and go.
 *   - The server's "My lists" read with counts made by the database
 *     (list-summaries-logic.ts). Its row mapping, toListSummary, is tested below.
 *
 * The ids are SYNTHETIC and match no row anywhere (see the inventory smoke for
 * why that matters): never point this file at a real database.
 */
import {
  createInMemoryDb,
  createDataLayer,
  clearRegistry,
  registerApp,
  safeRandomUUID,
  type CortexDb,
  type DbRow,
} from "@platform/cortex-core";
import { buildCtx } from "../../../cortex/build-ctx";
import { manifest } from "../manifest";
import { createShoppingIntents } from "../intents";
import { createShoppingListeners } from "../events";
import {
  buildItemSuggestions,
  createShoppingLogic,
  ITEMS_TABLE,
  LIST_NAME_MAX,
  ITEM_NAME_MAX,
  LISTS_TABLE,
  QUANTITY_MAX,
  SUGGESTIONS_MAX,
  TYPE_LINKS_TABLE,
  TYPES_TABLE,
  matchItemSuggestions,
  rememberItem,
  toListSummary,
  type CreateListInput,
  type CreateListResult,
  type DeleteListInput,
  type DeleteListResult,
  type Item,
  type ItemSuggestion,
  type ListSummary,
  type ListType,
  type ListTypes,
} from "../logic";

const ME = buildCtx({
  userId: "deadbeef-dead-4dea-8dea-deadbeefdead",
  orgId: "facadefa-cade-4fac-8fac-facadefacade",
  isAdmin: false,
});
const SOMEONE_ELSE = buildCtx({
  userId: "c0ffeec0-ffee-4c0f-8c0f-c0ffeec0ffee",
  orgId: "facadefa-cade-4fac-8fac-facadefacade",
  isAdmin: false,
});

let failures = 0;
function check(condition: unknown, message: string): void {
  if (condition) {
    console.log(`  ✓ ${message}`);
  } else {
    failures += 1;
    console.error(`  ✗ ${message}`);
  }
}
async function rejects(run: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await run();
    check(false, message);
  } catch {
    check(true, message);
  }
}
const tick = () => new Promise((r) => setTimeout(r, 5));

/**
 * Stand-ins for the two INJECTED server seams. Each list gets its own org (as
 * create-list-core does); deleting a list deletes its items and links (as the
 * FK cascades do). `deleteRefusal` makes the next delete return a refusal.
 */
function fakeSeams(db: CortexDb) {
  const created: CreateListInput[] = [];
  let deleteRefusal: "lastOrg" | "otherMembers" | "hideFailed" | null = null;
  return {
    created,
    refuseNextDelete(reason: "lastOrg" | "otherMembers" | "hideFailed") {
      deleteRefusal = reason;
    },
    async createList(input: CreateListInput, ctx: { userId: string }): Promise<CreateListResult> {
      created.push(input);
      const listId = safeRandomUUID();
      const orgId = safeRandomUUID();
      await db.insert(LISTS_TABLE, { id: listId, org_id: orgId, owner_id: ctx.userId, name: input.name });
      return { listId, orgId };
    },
    async deleteList(input: DeleteListInput): Promise<DeleteListResult> {
      if (deleteRefusal) {
        const error = deleteRefusal;
        deleteRefusal = null;
        return { error };
      }
      await db.delete(ITEMS_TABLE, { list_id: input.id });
      await db.delete(TYPE_LINKS_TABLE, { list_id: input.id });
      await db.delete(LISTS_TABLE, { id: input.id });
      return { deleted: true };
    },
  };
}

async function main(): Promise<void> {
  console.log("Shopping logic smoke\n");
  clearRegistry();
  const db = createInMemoryDb();
  const seams = fakeSeams(db);
  const logic = createShoppingLogic({
    db,
    emit: async () => {},
    createList: seams.createList,
    deleteList: seams.deleteList,
  });
  registerApp(manifest, createShoppingIntents(logic), createShoppingListeners(logic));
  const { runIntent } = createDataLayer({ db });
  const run = <T>(name: string, input: unknown, ctx = ME) => runIntent<T>(`shopping.${name}`, input, ctx);
  const lists = () => run<ListSummary[]>("list_lists", {});
  const items = (listId: string) => run<Item[]>("list_items", { listId });
  const summary = async (listId: string) => (await lists()).find((l) => l.id === listId);
  const byName = (all: Item[], name: string) => all.find((i) => i.name === name);

  // --- lists ------------------------------------------------------------------
  console.log("Lists:");
  const a = await run<CreateListResult>("create_list", { name: "  Groceries  " });
  check("listId" in a, "create_list returns the new list's id and org");
  check(seams.created[0]?.name === "Groceries", "the list name reaches the server trimmed");
  const b = await run<CreateListResult>("create_list", { name: "Pharmacy" });
  if (!("listId" in a) || !("listId" in b)) throw new Error("create_list failed — cannot go on");
  const A = a.listId;
  const B = b.listId;
  check((await lists()).length === 2, "My lists shows both lists");
  const fresh = await summary(A);
  check(fresh?.total === 0 && fresh?.toBuy === 0, "a new list counts 0 / 0");
  await rejects(() => run("create_list", { name: "   " }), "an empty list name is refused");
  await rejects(() => run("create_list", { name: "x".repeat(LIST_NAME_MAX + 1) }), "a list name over the limit is refused");
  check(seams.created.length === 2, "a refused name never reaches the server");

  await run("rename_list", { id: A, name: " Supermarket " });
  check((await run<{ name: string } | null>("get_list", { id: A }))?.name === "Supermarket", "rename_list renames (trimmed)");
  check((await run<unknown>("get_list", { id: "no-such-list" })) === null, "get_list of an unknown id is null");

  // --- items ------------------------------------------------------------------
  console.log("\nItems:");
  const milk = await run<{ id: string }>("add_item", { listId: A, name: " Milk ", quantity: " 2 " });
  await tick();
  await run("add_item", { listId: A, name: "Bread", quantity: "" });
  await tick();
  const eggs = await run<{ id: string }>("add_item", { listId: A, name: "Eggs", quantity: "12" });
  await tick();
  const row = db.rows(ITEMS_TABLE).find((r: DbRow) => r.id === milk.id);
  const listRow = db.rows(LISTS_TABLE).find((r: DbRow) => r.id === A);
  check(row?.org_id === listRow?.org_id && row?.org_id !== ME.orgId, "a new item takes its LIST's org, not the active org");
  check(row?.owner_id === ME.userId && row?.list_id === A, "a new item carries owner_id and list_id");
  let aItems = await items(A);
  check(aItems.length === 3, "list_items returns the 3 items");
  check(byName(aItems, "Milk")?.quantity === "2", "name and quantity are saved trimmed");
  check(aItems.every((i) => !i.checked), "new items are not bought");
  await rejects(() => run("add_item", { listId: A, name: "  ", quantity: "" }), "an empty item name is refused");
  await rejects(
    () => run("add_item", { listId: A, name: "x".repeat(ITEM_NAME_MAX + 1), quantity: "" }),
    "an item name over the limit is refused",
  );
  await rejects(
    () => run("add_item", { listId: A, name: "Tea", quantity: "x".repeat(QUANTITY_MAX + 1) }),
    "a quantity over the limit is refused",
  );
  await rejects(() => run("add_item", { listId: "no-such-list", name: "Tea", quantity: "" }), "adding to an unknown list fails");

  const bread = byName(aItems, "Bread");
  if (bread) await run("update_item", { id: bread.id, name: "Whole bread", quantity: "1" });
  aItems = await items(A);
  check(byName(aItems, "Whole bread")?.quantity === "1" && !byName(aItems, "Bread"), "update_item renames and sets the quantity");

  // --- tick / untick and the counts ------------------------------------------------
  console.log("\nTick and counts:");
  await run("set_checked", { id: milk.id, checked: true });
  check(byName(await items(A), "Milk")?.checked === true, "set_checked ticks an item");
  let s = await summary(A);
  check(s?.total === 3 && s?.toBuy === 2, "My lists counts 3 items, 2 to buy");
  await run("set_checked", { id: milk.id, checked: false });
  s = await summary(A);
  check(byName(await items(A), "Milk")?.checked === false && s?.toBuy === 3, "unticking puts it back to buy (3)");
  await run("set_checked", { id: milk.id, checked: true });
  await run("set_checked", { id: eggs.id, checked: true });
  await run("add_item", { listId: B, name: "Aspirin", quantity: "" });
  await tick();
  s = await summary(A);
  const sb = await summary(B);
  check(s?.total === 3 && s?.toBuy === 1, "list A: 3 items, 1 to buy");
  check(sb?.total === 1 && sb?.toBuy === 1, "list B counts only its own item");
  const fromDb = toListSummary({ id: "l", name: "n", org_id: "o", total: [{ count: 5 }], to_buy: [{ count: 2 }] });
  check(fromDb.total === 5 && fromDb.toBuy === 2, "toListSummary reads the counts the database made");
  const noCounts = toListSummary({ id: "l", name: "n", org_id: "o" });
  check(noCounts.total === 0 && noCounts.toBuy === 0, "toListSummary: missing counts are 0");

  // --- item memory -------------------------------------------------------------
  console.log("\nItem memory:");
  await run("add_item", { listId: B, name: "milk  ", quantity: "" });
  await tick();
  const memory = await run<ItemSuggestion[]>("item_suggestions", {});
  const milkMemory = memory.find((m) => m.name.toLowerCase() === "milk");
  check(milkMemory?.count === 2, "the same name on two lists (any case) is one memory, used twice");
  check(milkMemory?.name === "milk", "the memory keeps the newest spelling");
  check(memory[0]?.name === "milk", "the most used name comes first");
  check(memory.some((m) => m.name === "Eggs"), "bought items are remembered too");
  check(matchItemSuggestions(memory, "mi", []).some((m) => m.name === "milk"), "typing 'mi' suggests milk");
  check(matchItemSuggestions(memory, "m", []).length === 0, "one typed letter suggests nothing");
  check(matchItemSuggestions(memory, "MILK", []).length === 0, "the exact name typed is not suggested");
  check(matchItemSuggestions(memory, "mi", ["Milk"]).length === 0, "a name already on the list is not suggested");
  check(matchItemSuggestions(memory, "br", []).some((m) => m.name === "Whole bread"), "a later word matches too ('br' → Whole bread)");
  const T0 = "2026-01-01T00:00:00.000Z";
  const raw = buildItemSuggestions([
    { name: "Whole  bread", created_at: T0 },
    { name: " whole bread ", created_at: T0 },
    { name: "   ", created_at: T0 },
  ]);
  check(raw.length === 1 && raw[0]?.count === 2, "inner / outer spaces are one name; a blank name is skipped");
  check(raw[0]?.name === "Whole bread", "on a created_at tie the first spelling is kept");
  const many = buildItemSuggestions(
    ["oat bread", "bread", "brown rice", "brie", "broth", "brandy", "bran", "rye bread"].map((name, i) => ({
      name,
      created_at: `2026-01-0${i + 1}T00:00:00.000Z`,
    })),
  );
  const br = matchItemSuggestions(many, "br", []);
  check(br.length === SUGGESTIONS_MAX, `at most ${SUGGESTIONS_MAX} suggestions`);
  check(br.every((m) => m.name.startsWith("br")), "names that start with the text come before a later word");
  const remembered = rememberItem(memory, "Tea", "2099-01-01T00:00:00.000Z");
  check(remembered.find((m) => m.name === "Tea")?.count === 1, "rememberItem adds a new name");
  check(rememberItem(memory, "MILK", "2099-01-01T00:00:00.000Z").find((m) => m.name === "MILK")?.count === 3, "rememberItem counts a known name again");

  // --- clear bought ---------------------------------------------------------------
  console.log("\nClear bought:");
  const aspirin = byName(await items(B), "Aspirin");
  if (aspirin) await run("set_checked", { id: aspirin.id, checked: true });
  const cleared = await run<{ cleared: number }>("clear_bought", { listId: A });
  aItems = await items(A);
  check(cleared.cleared === 2, "clear_bought clears the 2 bought items");
  check(aItems.length === 1 && aItems[0]?.name === "Whole bread", "the item still to buy stays");
  const bItems = await items(B);
  check(bItems.length === 2 && byName(bItems, "Aspirin")?.checked === true, "another list's bought items are untouched");
  if (aspirin) await run("set_checked", { id: aspirin.id, checked: false });
  check((await run<{ cleared: number }>("clear_bought", { listId: A })).cleared === 0, "clearing again clears 0");

  const last = aItems[0];
  if (last) await run("delete_item", { id: last.id });
  s = await summary(A);
  check((await items(A)).length === 0 && s?.total === 0, "delete_item deletes; the list counts 0");

  // --- types --------------------------------------------------------------------------
  console.log("\nList types:");
  const home = await run<ListType | { error: string }>("create_type", { name: " Home ", color: "amber" });
  const work = await run<ListType | { error: string }>("create_type", { name: "Work", color: "violet" });
  if (!("id" in home) || !("id" in work)) throw new Error("create_type failed — cannot go on");
  check(home.name === "Home" && home.position === 0 && work.position === 1, "create_type: trimmed, appended in order");
  const dup = await run<{ error?: string }>("create_type", { name: "HOME", color: "teal" });
  check(dup.error === "nameExists", "a duplicate type name (other case) → nameExists");
  check(db.rows(TYPES_TABLE).length === 2, "the duplicate was not written");
  await rejects(() => run("create_type", { name: "Gym", color: "Amber!" }), "a colour that is not a token is refused");
  const clash = await run<{ error?: string }>("update_type", { id: work.id, name: "home", color: "violet" });
  check(clash.error === "nameExists", "renaming to another type's name → nameExists");
  const recase = await run<ListType | { error: string }>("update_type", { id: home.id, name: "HOME", color: "rose" });
  check("id" in recase && recase.name === "HOME" && recase.color === "rose", "renaming a type to its own name in another case is allowed");
  const gone = await run<{ error?: string }>("update_type", { id: "no-such-type", name: "X", color: "teal" });
  check(gone.error === "notFound", "updating an unknown type → notFound");

  await run("set_list_type", { listId: A, typeId: home.id });
  await run("set_list_type", { listId: B, typeId: work.id });
  let t = await run<ListTypes>("list_types", {});
  check(t.available && t.types.length === 2, "list_types returns my 2 types");
  check(t.links[A] === home.id && t.links[B] === work.id, "each list carries its type");
  await run("set_list_type", { listId: A, typeId: work.id });
  t = await run<ListTypes>("list_types", {});
  check(t.links[A] === work.id && db.rows(TYPE_LINKS_TABLE).filter((r: DbRow) => r.list_id === A).length === 1, "changing a list's type keeps one link");
  await run("set_list_type", { listId: A, typeId: null });
  t = await run<ListTypes>("list_types", {});
  check(!(A in t.links), "no type removes the link");
  const theirs = await run<ListTypes>("list_types", {}, SOMEONE_ELSE);
  check(theirs.types.length === 0 && Object.keys(theirs.links).length === 0, "types are personal: another user sees none of mine");
  await run("delete_type", { id: home.id });
  t = await run<ListTypes>("list_types", {});
  check(t.types.length === 1 && t.types[0]?.id === work.id, "delete_type deletes the type");
  const gym = await run<ListType | { error: string }>("create_type", { name: "Gym", color: "teal" });
  check("id" in gym && gym.position === 2, "a new type goes after the last one (position 2)");

  const noTables: CortexDb = {
    ...db,
    async select(table, match) {
      if (table === TYPES_TABLE) throw new Error("Could not find the table 'public.shopping_list_types' in the schema cache");
      return db.select(table, match);
    },
  };
  const unmigrated = createShoppingLogic({ db: noTables, emit: async () => {}, createList: seams.createList, deleteList: seams.deleteList });
  const none = await unmigrated.listTypes({}, ME);
  check(!none.available && none.types.length === 0, "types not migrated yet → available: false, not an error");
  const broken: CortexDb = {
    ...db,
    async select(table, match) {
      if (table === TYPES_TABLE) throw new Error("boom");
      return db.select(table, match);
    },
  };
  const failing = createShoppingLogic({ db: broken, emit: async () => {}, createList: seams.createList, deleteList: seams.deleteList });
  await rejects(() => failing.listTypes({}, ME), "any other read error is still thrown");

  // --- delete a list ------------------------------------------------------------------------
  console.log("\nDelete a list:");
  seams.refuseNextDelete("otherMembers");
  const refused = await run<{ error?: string }>("delete_list", { id: B });
  check(refused.error === "otherMembers" && (await summary(B)) !== undefined, "a refused delete reports why and keeps the list");
  const deleted = await run<{ deleted?: boolean }>("delete_list", { id: B });
  check(deleted.deleted === true, "delete_list deletes");
  check((await lists()).length === 1 && (await summary(B)) === undefined, "My lists no longer shows it");
  check(db.rows(ITEMS_TABLE).every((r: DbRow) => r.list_id !== B), "its items are gone (the stand-in's cascade — the real one is the FK)");

  // --- audit ---------------------------------------------------------------------------------
  console.log("\nAudit:");
  const log = db.rows("ai_log");
  check(
    ["shopping.list_lists", "shopping.add_item", "shopping.set_checked", "shopping.clear_bought", "shopping.create_type"].every(
      (name) => log.some((r: DbRow) => r.intent === name),
    ),
    "runIntent writes an ai_log row for reads and writes",
  );

  if (failures > 0) {
    throw new Error(`${failures} check(s) failed`);
  }
  console.log("\n✅ Shopping smoke passed.");
}

main().catch((err) => {
  console.error("\n❌ Shopping smoke FAILED\n", err);
  process.exit(1);
});
