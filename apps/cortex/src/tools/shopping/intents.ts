/**
 * Shopping — the AI API ("the connection file", Standard §4).
 *
 * Handlers delegate to `logic` and receive `ctx` from the shell. Every name is
 * `shopping.<action>`. Length caps mirror the table CHECK constraints.
 */
import { z } from "zod";
import { defineIntent } from "@platform/cortex-core";
import { ITEM_NAME_MAX, LIST_NAME_MAX, QUANTITY_MAX, TYPE_NAME_MAX, type ShoppingLogic } from "./logic";

const list = z.object({ id: z.string(), name: z.string(), orgId: z.string() });
const listSummary = list.extend({ toBuy: z.number(), total: z.number() });
const item = z.object({
  id: z.string(),
  name: z.string(),
  quantity: z.string(),
  checked: z.boolean(),
  createdAt: z.string(),
});
const itemName = z.string().trim().min(1).max(ITEM_NAME_MAX);
const listType = z.object({ id: z.string(), name: z.string(), color: z.string(), position: z.number() });
/** A design-system accent token NAME (mirrors the DB CHECK), never a colour value. */
const colorToken = z.string().regex(/^[a-z]{2,20}$/);
const quantity = z.string().trim().max(QUANTITY_MAX);
const id = z.object({ id: z.string() });

export function createShoppingIntents(logic: ShoppingLogic) {
  return [
    // READ. Every list the user can read, across all their organizations.
    defineIntent({
      name: "shopping.list_lists",
      description:
        "List all of the user's shopping lists (created or shared with them), with how many items are left to buy",
      input: z.object({}),
      output: z.array(listSummary),
      handler: (input, ctx) => logic.listLists(input, ctx),
    }),
    // READ. One list by id (null when the user cannot read it).
    defineIntent({
      name: "shopping.get_list",
      description: "Get one of the user's shopping lists by id",
      input: z.object({ id: z.string().min(1) }),
      output: list.nullable(),
      handler: (input, ctx) => logic.getList(input, ctx),
    }),
    // Creates the list's own root organization, installs this tool there and
    // inserts the list. The screen then opens it in place (no org switch).
    defineIntent({
      name: "shopping.create_list",
      description:
        "Create a new shopping list (home, office, event…) in its own small organization and return the list and organization ids",
      input: z.object({ name: z.string().trim().min(1).max(LIST_NAME_MAX) }),
      output: z.object({ listId: z.string(), orgId: z.string() }),
      handler: (input, ctx) => logic.createList(input, ctx),
    }),

    defineIntent({
      name: "shopping.rename_list",
      description: "Rename the shopping list (the list's name only)",
      input: z.object({ id: z.string(), name: z.string().trim().min(1).max(LIST_NAME_MAX) }),
      output: id,
      handler: (input, ctx) => logic.renameList(input, ctx),
    }),
    // Deletes the list and its items, then hides its org. Refused — with the
    // list left intact — when the org is the user's last or has other members.
    defineIntent({
      name: "shopping.delete_list",
      description: "Delete the shopping list with all its items and hide its organization",
      input: id,
      output: z.union([
        z.object({ deleted: z.literal(true) }),
        z.object({ error: z.enum(["lastOrg", "otherMembers", "hideFailed"]) }),
      ]),
      handler: (input, ctx) => logic.deleteList(input, ctx),
    }),

    // --- items ----------------------------------------------------------------
    defineIntent({
      name: "shopping.list_items",
      description: "List the items on one shopping list (by listId)",
      input: z.object({ listId: z.string().min(1) }),
      output: z.array(item),
      handler: (input, ctx) => logic.listItems(input, ctx),
    }),
    defineIntent({
      name: "shopping.add_item",
      description: "Add an item (name and optional free-text quantity) to the shopping list",
      input: z.object({ listId: z.string(), name: itemName, quantity }),
      output: z.object({ id: z.string(), createdAt: z.string() }),
      handler: (input, ctx) => logic.addItem(input, ctx),
    }),
    defineIntent({
      name: "shopping.update_item",
      description: "Change an item's name and quantity",
      input: z.object({ id: z.string(), name: itemName, quantity }),
      output: id,
      handler: (input, ctx) => logic.updateItem(input, ctx),
    }),
    defineIntent({
      name: "shopping.set_checked",
      description: "Check an item off as bought, or uncheck it",
      input: z.object({ id: z.string(), checked: z.boolean() }),
      output: id,
      handler: (input, ctx) => logic.setChecked(input, ctx),
    }),
    defineIntent({
      name: "shopping.delete_item",
      description: "Delete an item from the shopping list",
      input: id,
      output: id,
      handler: (input, ctx) => logic.deleteItem(input, ctx),
    }),
    defineIntent({
      name: "shopping.clear_bought",
      description: "Delete every item checked off as bought on one shopping list (by listId)",
      input: z.object({ listId: z.string().min(1) }),
      output: z.object({ cleared: z.number() }),
      handler: (input, ctx) => logic.clearBought(input, ctx),
    }),
    defineIntent({
      name: "shopping.item_suggestions",
      description:
        "Item memory: every item name on any of the user's lists (bought or not), most used first",
      input: z.object({}),
      output: z.array(z.object({ name: z.string(), count: z.number(), lastUsed: z.string() })),
      handler: (input, ctx) => logic.itemSuggestions(input, ctx),
    }),

    // --- sharing a list (invite links, PR 5/5, ARCHITECTURE.md #57) ----------
    // Each names a LIST; the server finds its org under RLS (never from the
    // browser). The database functions check members.manage / membership again.
    defineIntent({
      name: "shopping.list_sharing",
      description:
        "Whether the user may see and manage one shopping list, and (for its managers) who is on it",
      input: z.object({ listId: z.string().min(1) }),
      output: z.object({
        hasAccess: z.boolean(),
        canManage: z.boolean(),
        canShare: z.boolean(),
        memberCount: z.number(),
        members: z.array(
          z.object({
            userId: z.string(),
            name: z.string().nullable(),
            isManager: z.boolean(),
            isSelf: z.boolean(),
          }),
        ),
        available: z.boolean(),
      }),
      handler: (input, ctx) => logic.share.sharing(input, ctx),
    }),
    // The code is a secret: kept out of ai_log (the ai_log trigger of #41 is
    // the second lock).
    defineIntent({
      name: "shopping.create_invite",
      description: "Create a one-time invite link to the shopping list (managers only)",
      input: z.object({ listId: z.string().min(1) }),
      output: z.union([
        z.object({ code: z.string() }),
        z.object({ error: z.enum(["notAllowed", "tooMany"]) }),
      ]),
      redactInLog: ["code"],
      handler: (input, ctx) => logic.share.createInvite(input, ctx),
    }),
    defineIntent({
      name: "shopping.list_open_invites",
      description: "The shopping list's invite links that can still be used, with when each expires (managers only)",
      input: z.object({ listId: z.string().min(1) }),
      // Ids and times only — the code never leaves the database.
      output: z.object({
        links: z.array(z.object({ id: z.string(), expiresAt: z.string(), createdAt: z.string() })),
      }),
      handler: (input, ctx) => logic.share.openInvites(input, ctx),
    }),
    defineIntent({
      name: "shopping.revoke_invite",
      description: "Cancel one of the shopping list's invite links (managers only)",
      input: z.object({ linkId: z.string().min(1) }),
      output: z.object({ revoked: z.literal(true) }),
      handler: (input, ctx) => logic.share.revokeInvite(input, ctx),
    }),
    defineIntent({
      name: "shopping.remove_member",
      description: "Remove a member (not a manager) from the shopping list (managers only)",
      input: z.object({ listId: z.string().min(1), userId: z.string().min(1) }),
      output: z.union([
        z.object({ removed: z.literal(true) }),
        z.object({ error: z.enum(["manager", "self", "notFound", "notAllowed"]) }),
      ]),
      handler: (input, ctx) => logic.share.removeMember(input, ctx),
    }),
    defineIntent({
      name: "shopping.leave_list",
      description:
        "Leave the shopping list (a member who is not its manager, while someone else stays on it)",
      input: z.object({ listId: z.string().min(1) }),
      output: z.union([
        z.object({ left: z.literal(true) }),
        z.object({ error: z.enum(["manager", "soleMember", "notMember", "notList"]) }),
      ]),
      handler: (input, ctx) => logic.share.leaveList(input, ctx),
    }),

    // --- personal list types --------------------------------------------------
    defineIntent({
      name: "shopping.list_types",
      description:
        "The user's own list types (name and colour) and which type each of their lists carries",
      input: z.object({}),
      output: z.object({
        available: z.boolean(),
        types: z.array(listType),
        links: z.record(z.string(), z.string()),
      }),
      handler: (input, ctx) => logic.listTypes(input, ctx),
    }),
    defineIntent({
      name: "shopping.create_type",
      description: "Create one of the user's own list types (home, work…) with a colour",
      input: z.object({ name: z.string().trim().min(1).max(TYPE_NAME_MAX), color: colorToken }),
      // The new type, or "nameExists" (the user already has a type by that name).
      output: z.union([listType, z.object({ error: z.literal("nameExists") })]),
      handler: (input, ctx) => logic.createType(input, ctx),
    }),
    defineIntent({
      name: "shopping.update_type",
      description: "Rename and/or recolour one of the user's own list types",
      input: z.object({
        id: z.string().min(1),
        name: z.string().trim().min(1).max(TYPE_NAME_MAX),
        color: colorToken,
      }),
      // The updated type, or a refusal the screen explains.
      output: z.union([listType, z.object({ error: z.enum(["nameExists", "notFound"]) })]),
      handler: (input, ctx) => logic.updateType(input, ctx),
    }),
    defineIntent({
      name: "shopping.delete_type",
      description:
        "Delete one of the user's own list types; lists that carried it lose the type, the lists stay",
      input: z.object({ id: z.string().min(1) }),
      output: z.object({ id: z.string() }),
      handler: (input, ctx) => logic.deleteType(input, ctx),
    }),
    defineIntent({
      name: "shopping.set_list_type",
      description: "Give one of the user's lists one of their types, or none (typeId null)",
      input: z.object({ listId: z.string().min(1), typeId: z.string().min(1).nullable() }),
      output: z.object({ listId: z.string() }),
      handler: (input, ctx) => logic.setListType(input, ctx),
    }),
  ];
}
