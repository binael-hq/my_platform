"use client";

/**
 * react-query hook: may the signed-in person manage this shopping list, and
 * (for its managers) who is on it. Same shape as the other shopping hooks: the
 * queryFn calls the server action and a `!res.ok` becomes a thrown Error.
 * ARCHITECTURE.md #57.
 */
import { useQuery } from "@tanstack/react-query";
import { runIntentAction } from "@/cortex/actions";
import type { ListSharing } from "@/tools/shopping/share";

export const listSharingKey = (listId: string) => ["shopping", "sharing", listId] as const;

export function useListSharing(listId: string) {
  const query = useQuery({
    queryKey: listSharingKey(listId),
    queryFn: async (): Promise<ListSharing> => {
      const res = await runIntentAction("shopping.list_sharing", { listId });
      if (!res.ok) throw new Error(res.code);
      return res.data as ListSharing;
    },
  });
  // Unknown (loading or failed) = not a manager: the menu offers less, never more.
  return { ...query, canManage: query.data?.canManage === true };
}
