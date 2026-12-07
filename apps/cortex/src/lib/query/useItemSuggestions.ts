"use client";

/**
 * react-query hook for the item memory (stage 3): every item name on any of
 * the user's lists, bought or not, most used first. Read once per session and
 * matched on the device while typing (no request per keystroke). The list
 * screen patches it after adding an item (rememberItem), so a new name is
 * remembered at once.
 *
 * NEVER BLOCKS ADDING: on loading or a read error there are simply no
 * suggestions.
 */
import { useQuery } from "@tanstack/react-query";
import { runIntentAction } from "@/cortex/actions";
import type { ItemSuggestion } from "@/tools/shopping/logic";

export const ITEM_SUGGESTIONS_KEY = ["shopping", "suggestions"] as const;

export function useItemSuggestions(enabled: boolean) {
  const query = useQuery({
    queryKey: ITEM_SUGGESTIONS_KEY,
    queryFn: async (): Promise<ItemSuggestion[]> => {
      const res = await runIntentAction("shopping.item_suggestions", {});
      if (!res.ok) throw new Error(res.code);
      return res.data as ItemSuggestion[];
    },
    // Only once the add row is open — "My lists" and a list at rest don't pay for it.
    enabled,
  });
  return query.isError ? [] : (query.data ?? []);
}
