/**
 * Shopping — the SERVER read behind "My lists" and the Home card
 * (`shopping.list_lists`).
 *
 * SERVER-ONLY, same seam as delete-list-logic.ts: it uses the actor's RLS
 * client directly, because the generic CortexDb can only read whole rows. The
 * database counts each list's items (PostgREST embedded `count`), so ONE read
 * returns the lists with their counts and NO item rows: with 5 lists of 30
 * items, 5 rows instead of 155. No migration — the counts are plain SELECTs
 * under the same RLS (`auth_user_can_read`) as reading the items themselves.
 */
import "server-only";

import type { SupabaseClient } from "@platform/db";
import type { DbRow } from "@platform/cortex-core";
import { ITEMS_TABLE, LISTS_TABLE, toListSummary, type ListSummary } from "./logic";

/** The lists + two counts of their items; `to_buy` is narrowed below. */
const SUMMARY_SELECT = `id, name, org_id, total:${ITEMS_TABLE}(count), to_buy:${ITEMS_TABLE}(count)`;

export function createShoppingListSummaries({ getRls }: { getRls: () => Promise<SupabaseClient> }) {
  return async function readListSummaries(): Promise<ListSummary[]> {
    const rls = await getRls();
    // NO org filter, like the generic path: RLS returns every list of every org
    // the user is a member of. `to_buy.checked = false` filters only what the
    // `to_buy` count counts (checked is NOT NULL), never the lists themselves.
    const { data, error } = await rls
      .from(LISTS_TABLE)
      .select(SUMMARY_SELECT)
      .eq("to_buy.checked", false);
    // Throw, never "no lists": a denied read must not look like an empty screen.
    if (error) throw new Error(`shopping.list_lists(${LISTS_TABLE}): ${error.message}`);
    return ((data ?? []) as unknown as DbRow[]).map(toListSummary);
  };
}
