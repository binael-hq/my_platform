/**
 * Shopping — internal business logic (Standard §2 `logic.ts`).
 *
 * Stage 1, step 1 registers the tool and its one privileged write: creating a
 * list, which also creates the list's own root organization and installs the
 * tool there (see create-list-core.ts). That write needs the service client, so
 * it is INJECTED — the server passes the real implementation, the client a
 * throwing stub (same seam as candidates.invite).
 *
 * Every list lives in its own org (`shopping_lists_org_id_key`). Stage 2 reads
 * ACROSS orgs: "My lists" is every list RLS lets the user read — the lists of
 * every org they are a member of (created or shared) — with NO org filter, and a
 * list opens by its id, without switching the active org. RLS is the
 * enforcement point (`auth_user_can_read` / `can_write`: a member of the list's
 * org). A new item takes its LIST's org, never the active one (the composite FK
 * (list_id, org_id) requires it). Nothing reads "the active org's list" any
 * more — the Home card shows "My lists" too.
 */
import { safeRandomUUID, type Ctx, type CortexDb, type DbRow } from "@platform/cortex-core";
import type {
  CreateInviteResult,
  LeaveListResult,
  ListSharing,
  OpenInvite,
  RemoveMemberResult,
} from "./share";

export const LISTS_TABLE = "shopping_lists";
export const ITEMS_TABLE = "shopping_list_items";
// Personal list types (migration 20261123000001) — owner-only, no org_id.
export const TYPES_TABLE = "shopping_list_types";
export const TYPE_LINKS_TABLE = "shopping_list_type_links";

/** Mirrors shopping_list_types.name CHECK (1–40 after trimming). */
export const TYPE_NAME_MAX = 40;

/** Mirrors shopping_lists.name CHECK (1–100). */
export const LIST_NAME_MAX = 100;
/** Mirrors shopping_list_items.name CHECK (1–200). */
export const ITEM_NAME_MAX = 200;
/** Mirrors shopping_list_items.quantity CHECK (<= 50; '' = none). */
export const QUANTITY_MAX = 50;

export interface List {
  id: string;
  name: string;
  /** The list's own org. */
  orgId: string;
}

/** A list on "My lists", with its item counts. */
export interface ListSummary extends List {
  /** Items not checked off yet. */
  toBuy: number;
  total: number;
}

/** One of the user's OWN list types: a name and a colour TOKEN name. */
export interface ListType {
  id: string;
  name: string;
  /** An accent token name (amber, green…); the screen maps unknown ones to neutral. */
  color: string;
  position: number;
}

/**
 * The user's types and which type each of their lists carries. `available`
 * is false while the types tables are not in the database yet — the screens
 * then show the lists without types instead of failing.
 */
export interface ListTypes {
  available: boolean;
  types: ListType[];
  /** listId → typeId (only the lists that have one). */
  links: Record<string, string>;
}

export interface CreateTypeInput {
  name: string;
  color: string;
}
/** The new type, or a refusal the screen explains (the user already has one by that name). */
export type CreateTypeResult = ListType | { error: "nameExists" };

/** Rename and/or recolour one of the user's types. */
export interface UpdateTypeInput {
  id: string;
  name: string;
  color: string;
}
/** The updated type, or a refusal the screen explains. */
export type UpdateTypeResult = ListType | { error: "nameExists" | "notFound" };

export interface DeleteTypeInput {
  id: string;
}

/** Mirrors shopping_list_types_owner_name_key: lower(btrim(name)). */
export function sameTypeName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}
/** typeId null = the list has no type (for this user). */
export interface SetListTypeInput {
  listId: string;
  typeId: string | null;
}

export interface GetListInput {
  id: string;
}
export interface ListItemsInput {
  listId: string;
}

export interface Item {
  id: string;
  name: string;
  /** Free text ("2", "1 kg"); '' = none. */
  quantity: string;
  checked: boolean;
  createdAt: string;
}

export interface AddItemInput {
  listId: string;
  name: string;
  quantity: string;
}
export interface UpdateItemInput {
  id: string;
  name: string;
  quantity: string;
}
export interface SetCheckedInput {
  id: string;
  checked: boolean;
}
export interface DeleteItemInput {
  id: string;
}
/** "Clear bought": delete every checked item of one list. */
export interface ClearBoughtInput {
  listId: string;
}

/**
 * Item memory (stage 3): one name the user has had on any of their lists,
 * bought or not. No table of its own — it is read from the items that exist.
 */
export interface ItemSuggestion {
  /** The most recent spelling of the name. */
  name: string;
  /** How many items, across all the user's lists, carry this name. */
  count: number;
  /** created_at of the newest of them (ISO). */
  lastUsed: string;
}

/** Suggestions shown at most while typing an item name. */
export const SUGGESTIONS_MAX = 5;
/** Typed characters before any suggestion is shown ("חל" → "חלב"). */
export const SUGGEST_MIN_CHARS = 2;

/** One spelling of a name for comparing: trimmed, single spaces, lower case. */
export function itemNameKey(name: string, locale?: string): string {
  return name.replace(/\s+/g, " ").trim().toLocaleLowerCase(locale);
}

/**
 * Group item rows by name (itemNameKey): how often, how recently, newest
 * spelling. Sorted most used first, then most recent.
 */
export function buildItemSuggestions(rows: readonly DbRow[]): ItemSuggestion[] {
  const byKey = new Map<string, ItemSuggestion>();
  for (const row of rows) {
    const name = String(row.name ?? "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    const createdAt = String(row.created_at ?? "");
    const key = itemNameKey(name);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { name, count: 1, lastUsed: createdAt });
    } else {
      prev.count += 1;
      if (createdAt > prev.lastUsed) {
        prev.lastUsed = createdAt;
        prev.name = name;
      }
    }
  }
  return [...byKey.values()].sort(
    (a, b) => b.count - a.count || b.lastUsed.localeCompare(a.lastUsed),
  );
}

/** The memory after adding one item — the screen patches its cache with it. */
export function rememberItem(
  all: readonly ItemSuggestion[],
  name: string,
  createdAt: string,
): ItemSuggestion[] {
  const key = itemNameKey(name);
  const found = all.some((s) => itemNameKey(s.name) === key);
  const next = found
    ? all.map((s) => (itemNameKey(s.name) === key ? { name, count: s.count + 1, lastUsed: createdAt } : s))
    : [...all, { name, count: 1, lastUsed: createdAt }];
  return next.sort((a, b) => b.count - a.count || b.lastUsed.localeCompare(a.lastUsed));
}

/**
 * The suggestions for what is typed: names that START with it first, then
 * names with a later word that starts with it; inside each group the input
 * order (most used, then most recent) is kept. Never the exact name typed, nor
 * one in `exclude` (the list's items still to buy). At most SUGGESTIONS_MAX;
 * none below SUGGEST_MIN_CHARS.
 */
export function matchItemSuggestions(
  all: readonly ItemSuggestion[],
  typed: string,
  exclude: readonly string[],
  locale?: string,
): ItemSuggestion[] {
  const needle = itemNameKey(typed, locale);
  if (needle.length < SUGGEST_MIN_CHARS) return [];
  const skip = new Set(exclude.map((n) => itemNameKey(n, locale)));
  const starts: ItemSuggestion[] = [];
  const wordStarts: ItemSuggestion[] = [];
  for (const s of all) {
    const key = itemNameKey(s.name, locale);
    if (key === needle || skip.has(key)) continue;
    if (key.startsWith(needle)) starts.push(s);
    else if (key.includes(` ${needle}`)) wordStarts.push(s);
  }
  return [...starts, ...wordStarts].slice(0, SUGGESTIONS_MAX);
}

export interface RenameListInput {
  id: string;
  name: string;
}
export interface DeleteListInput {
  id: string;
}
/** A refusal the screen explains; anything else is thrown (generic failure). */
export type DeleteListResult =
  | { deleted: true }
  | { error: "lastOrg" | "otherMembers" | "hideFailed" };

export interface CreateListInput {
  name: string;
}

/** The new list and the org it lives in — the caller switches to `orgId`. */
export interface CreateListResult {
  listId: string;
  orgId: string;
}

/**
 * Sharing a list (invite links, PR 5/5, ARCHITECTURE.md #57). Server only: the
 * server passes share-logic.ts; without it (the client runtime, tests) every
 * call throws. Each call names a LIST; the server finds its org under RLS.
 */
export interface ShoppingShare {
  /** May I see / manage this list (managers also get the member list). */
  sharing(input: { listId: string }, ctx: Ctx): Promise<ListSharing>;
  createInvite(input: { listId: string }, ctx: Ctx): Promise<CreateInviteResult>;
  openInvites(input: { listId: string }, ctx: Ctx): Promise<{ links: OpenInvite[] }>;
  /** Cancel by the link's id — the screen never holds a code. */
  revokeInvite(input: { linkId: string }, ctx: Ctx): Promise<{ revoked: true }>;
  removeMember(input: { listId: string; userId: string }, ctx: Ctx): Promise<RemoveMemberResult>;
  /** Leave the list (`leave_list_org`: not a manager, someone else stays). */
  leaveList(input: { listId: string }, ctx: Ctx): Promise<LeaveListResult>;
}

function serverOnly(name: string): never {
  throw new Error(`shopping.${name} runs server-side only`);
}
const SHARE_SERVER_ONLY: ShoppingShare = {
  sharing: () => serverOnly("list_sharing"),
  createInvite: () => serverOnly("create_invite"),
  openInvites: () => serverOnly("list_open_invites"),
  revokeInvite: () => serverOnly("revoke_invite"),
  removeMember: () => serverOnly("remove_member"),
  leaveList: () => serverOnly("leave_list"),
};

export interface ShoppingLogic {
  /** Sharing a list — server only (see {@link ShoppingShare}). */
  share: ShoppingShare;
  /** Every list the user can read, across all their orgs, with item counts. */
  listLists(input: Record<string, never>, ctx: Ctx): Promise<ListSummary[]>;
  /** One list by id; null when the user cannot read it. */
  getList(input: GetListInput, ctx: Ctx): Promise<List | null>;
  createList(input: CreateListInput, ctx: Ctx): Promise<CreateListResult>;
  renameList(input: RenameListInput, ctx: Ctx): Promise<{ id: string }>;
  deleteList(input: DeleteListInput, ctx: Ctx): Promise<DeleteListResult>;
  /** One list's items. */
  listItems(input: ListItemsInput, ctx: Ctx): Promise<Item[]>;
  addItem(input: AddItemInput, ctx: Ctx): Promise<{ id: string; createdAt: string }>;
  updateItem(input: UpdateItemInput, ctx: Ctx): Promise<{ id: string }>;
  setChecked(input: SetCheckedInput, ctx: Ctx): Promise<{ id: string }>;
  deleteItem(input: DeleteItemInput, ctx: Ctx): Promise<{ id: string }>;
  /** Delete the list's checked (bought) items; the items still to buy stay. */
  clearBought(input: ClearBoughtInput, ctx: Ctx): Promise<{ cleared: number }>;
  /** Item memory: every name on any list the user can read, bought or not. */
  itemSuggestions(input: Record<string, never>, ctx: Ctx): Promise<ItemSuggestion[]>;

  /** The user's own types + their list→type links; `available` false when the
   *  tables are not migrated yet. */
  listTypes(input: Record<string, never>, ctx: Ctx): Promise<ListTypes>;
  createType(input: CreateTypeInput, ctx: Ctx): Promise<CreateTypeResult>;
  /** Rename / recolour. A name another of the user's types has → "nameExists". */
  updateType(input: UpdateTypeInput, ctx: Ctx): Promise<UpdateTypeResult>;
  /** Delete a type. Its list links go with it (FK cascade); the lists stay. */
  deleteType(input: DeleteTypeInput, ctx: Ctx): Promise<{ id: string }>;
  setListType(input: SetListTypeInput, ctx: Ctx): Promise<{ listId: string }>;
}

/** PostgREST / Postgres wording for "this table does not exist (yet)". */
function isMissingTable(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /could not find the table|schema cache|relation .* does not exist/i.test(message);
}

function toType(row: DbRow): ListType {
  return {
    id: String(row.id),
    name: String(row.name),
    color: String(row.color),
    position: Number(row.position ?? 0),
  };
}

type Emit = (type: string, payload: unknown, ctx: Ctx) => Promise<void>;

function toList(row: DbRow): List {
  return { id: String(row.id), name: String(row.name), orgId: String(row.org_id) };
}

/** `[{ count: n }]` — what PostgREST returns for an embedded `table(count)`. */
function embeddedCount(value: unknown): number {
  const first = Array.isArray(value) ? (value[0] as { count?: unknown } | undefined) : undefined;
  return Number(first?.count ?? 0);
}

/**
 * One "My lists" row from a read that counted the items IN THE DATABASE:
 * `id, name, org_id, total:<items>(count), to_buy:<items>(count)` with
 * `to_buy.checked = false` (see list-summaries-logic.ts).
 */
export function toListSummary(row: DbRow): ListSummary {
  return { ...toList(row), total: embeddedCount(row.total), toBuy: embeddedCount(row.to_buy) };
}

function toItem(row: DbRow): Item {
  return {
    id: String(row.id),
    name: String(row.name),
    quantity: String(row.quantity ?? ""),
    checked: row.checked === true,
    createdAt: String(row.created_at),
  };
}

export function createShoppingLogic({
  db,
  emit: _emit,
  createList,
  deleteList,
  readListSummaries,
  share = SHARE_SERVER_ONLY,
  requireListManager,
}: {
  db: CortexDb;
  emit: Emit;
  /** INJECTED, server only: sharing a list (share-logic.ts). Omitted → throws. */
  share?: ShoppingShare;
  /** INJECTED, server only: the members.manage check before rename (share-logic.ts
   *  createListManagerCheck; ARCHITECTURE.md #57). Omitted (client runtime,
   *  tests) → no check here; the server always passes it. */
  requireListManager?: (listId: string, ctx: Ctx) => Promise<unknown>;
  /** INJECTED, server only: "My lists" with the counts made by the database
   *  (no item rows read). Without it — the client runtime, tests — the counts
   *  are made here from every item row. */
  readListSummaries?: (ctx: Ctx) => Promise<ListSummary[]>;
  /** INJECTED — the server passes the real implementation; the client passes a
   *  throwing stub (createList never runs client-side). */
  createList: (input: CreateListInput, ctx: Ctx) => Promise<CreateListResult>;
  /** INJECTED, same as createList — it hides the list's org (service client). */
  deleteList: (input: DeleteListInput, ctx: Ctx) => Promise<DeleteListResult>;
}): ShoppingLogic {
  return {
    share,
    async listLists(_input, ctx) {
      // NO org filter on purpose: RLS returns exactly the lists of the orgs the
      // user is a member of. On the server the database counts the items (one
      // read, no item rows); otherwise one read of every item, counted here.
      if (readListSummaries) return readListSummaries(ctx);
      const lists = (await db.select(LISTS_TABLE)).map(toList);
      const items = await db.select(ITEMS_TABLE);
      return lists.map((l) => {
        const mine = items.filter((i) => String(i.list_id) === l.id);
        return { ...l, total: mine.length, toBuy: mine.filter((i) => i.checked !== true).length };
      });
    },

    async getList(input, _ctx) {
      const [row] = await db.select(LISTS_TABLE, { id: input.id });
      return row ? toList(row) : null;
    },
    createList,

    async renameList(input, ctx) {
      // Only a holder of members.manage in the list's org (server check; #40's
      // policy refuses it in the database too). Throws before any write.
      if (requireListManager) await requireListManager(input.id, ctx);
      // The list's name only — the org's name never changes.
      await db.update(
        LISTS_TABLE,
        { id: input.id },
        { name: input.name, updated_at: new Date().toISOString() },
      );
      return { id: input.id };
    },

    deleteList,

    async listItems(input, _ctx) {
      const rows = await db.select(ITEMS_TABLE, { list_id: input.listId });
      return rows.map(toItem);
    },

    async addItem(input, ctx) {
      // org_id is the LIST's org (read under RLS — an unreadable list is "not
      // found"); the composite FK (list_id, org_id) requires exactly that.
      const [list] = await db.select(LISTS_TABLE, { id: input.listId });
      if (!list) throw new Error("shopping: listNotFound");
      const id = safeRandomUUID();
      const now = new Date().toISOString();
      await db.insert(ITEMS_TABLE, {
        id,
        owner_id: ctx.userId,
        org_id: String(list.org_id),
        list_id: input.listId,
        name: input.name,
        quantity: input.quantity,
        created_at: now,
        updated_at: now,
      });
      return { id, createdAt: now };
    },

    async updateItem(input, _ctx) {
      await db.update(
        ITEMS_TABLE,
        { id: input.id },
        { name: input.name, quantity: input.quantity, updated_at: new Date().toISOString() },
      );
      return { id: input.id };
    },

    async setChecked(input, _ctx) {
      await db.update(
        ITEMS_TABLE,
        { id: input.id },
        { checked: input.checked, updated_at: new Date().toISOString() },
      );
      return { id: input.id };
    },

    async deleteItem(input, _ctx) {
      await db.delete(ITEMS_TABLE, { id: input.id });
      return { id: input.id };
    },

    async clearBought(input, _ctx) {
      // One DELETE … WHERE list_id = ? AND checked = true, under the same RLS
      // as deleting one item (auth_user_can_write). The count is read first,
      // for the screen; an item ticked meanwhile is cleared too.
      const bought = await db.select(ITEMS_TABLE, { list_id: input.listId, checked: true });
      if (bought.length === 0) return { cleared: 0 };
      await db.delete(ITEMS_TABLE, { list_id: input.listId, checked: true });
      return { cleared: bought.length };
    },

    async itemSuggestions(_input, _ctx) {
      // NO filter on purpose, like listLists: RLS returns the items of every
      // list the user is in (theirs and shared), bought ones included. Read
      // only — no new table, no migration.
      return buildItemSuggestions(await db.select(ITEMS_TABLE));
    },

    // --- personal list types (stage 2) ---------------------------------------
    // Owner-only RLS on both tables; the owner_id filters below are context.
    async listTypes(_input, ctx) {
      try {
        const types = (await db.select(TYPES_TABLE, { owner_id: ctx.userId }))
          .map(toType)
          .sort((a, b) => a.position - b.position);
        const links: Record<string, string> = {};
        for (const row of await db.select(TYPE_LINKS_TABLE, { owner_id: ctx.userId })) {
          links[String(row.list_id)] = String(row.type_id);
        }
        return { available: true, types, links };
      } catch (err) {
        // Not migrated yet: the screens show plain lists instead of failing.
        if (isMissingTable(err)) return { available: false, types: [], links: {} };
        throw err;
      }
    },

    async createType(input, ctx) {
      // Appended after the user's last type. A duplicate name (unique per user,
      // ignoring case) is checked HERE against the DB, not only on the screen
      // whose cache can be stale; the DB index still backs it up.
      const existing = await db.select(TYPES_TABLE, { owner_id: ctx.userId });
      if (existing.some((r) => sameTypeName(String(r.name), input.name))) {
        return { error: "nameExists" };
      }
      const position = existing.reduce((max, r) => Math.max(max, Number(r.position ?? 0) + 1), 0);
      // NO `id`: authenticated holds INSERT on (owner_id, name, color, position)
      // only (20261123000001) — naming `id` makes Postgres refuse the whole row
      // ("permission denied"). The DB generates it; read it back by name.
      await db.insert(TYPES_TABLE, {
        owner_id: ctx.userId,
        name: input.name,
        color: input.color,
        position,
      });
      const created = (await db.select(TYPES_TABLE, { owner_id: ctx.userId })).find((r) =>
        sameTypeName(String(r.name), input.name),
      );
      if (!created) throw new Error("shopping: createdTypeNotFound");
      return toType(created);
    },

    async updateType(input, ctx) {
      const existing = await db.select(TYPES_TABLE, { owner_id: ctx.userId });
      const current = existing.find((r) => String(r.id) === input.id);
      if (!current) return { error: "notFound" };
      // Unique per user, ignoring case — against the OTHER types (renaming
      // "Home" to "home" is the same type, allowed).
      if (existing.some((r) => String(r.id) !== input.id && sameTypeName(String(r.name), input.name))) {
        return { error: "nameExists" };
      }
      // ONLY columns authenticated may UPDATE: (name, color, position,
      // updated_at) — 20261123000001. Naming any other column is refused.
      const [updated] = await db.update(
        TYPES_TABLE,
        { id: input.id, owner_id: ctx.userId },
        { name: input.name, color: input.color, updated_at: new Date().toISOString() },
      );
      // No row back = nothing was changed (deleted meanwhile, or RLS hid it).
      if (!updated) return { error: "notFound" };
      return toType(updated);
    },

    async deleteType(input, ctx) {
      // shopping_list_type_links → types is ON DELETE CASCADE: the lists that
      // carried this type lose it; the lists themselves are untouched.
      await db.delete(TYPES_TABLE, { id: input.id, owner_id: ctx.userId });
      return { id: input.id };
    },

    async setListType(input, ctx) {
      // One link per (user, list): none → delete; else update or insert. The
      // INSERT policy also requires the list to be readable by the user.
      const match = { owner_id: ctx.userId, list_id: input.listId };
      const [existing] = await db.select(TYPE_LINKS_TABLE, match);
      if (input.typeId === null) {
        if (existing) await db.delete(TYPE_LINKS_TABLE, match);
      } else if (existing) {
        await db.update(TYPE_LINKS_TABLE, match, {
          type_id: input.typeId,
          updated_at: new Date().toISOString(),
        });
      } else {
        await db.insert(TYPE_LINKS_TABLE, { ...match, type_id: input.typeId });
      }
      return { listId: input.listId };
    },
  };
}
