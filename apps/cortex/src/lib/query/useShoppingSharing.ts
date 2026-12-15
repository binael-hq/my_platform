"use client";

/**
 * react-query hook: may the signed-in person manage this shopping list, and
 * (for its managers) who is on it. Same shape as the other shopping hooks: the
 * queryFn calls the server action and a `!res.ok` becomes a thrown Error.
 * ARCHITECTURE.md #57.
 */
import { useQuery } from "@tanstack/react-query";
import { runIntentAction } from "@/cortex/actions";
import type { ListSharing, MenuAccess } from "@/tools/shopping/share";

export const listSharingKey = (listId: string) => ["shopping", "sharing", listId] as const;

export function useListSharing(listId: string) {
  const query = useQuery({
    queryKey: listSharingKey(listId),
    queryFn: async (): Promise<ListSharing> => {
      const res = await runIntentAction("shopping.list_sharing", { listId });
      if (!res.ok) throw new Error(res.code);
      return res.data as ListSharing;
    },
    // A failure (e.g. the sharing migration not applied yet) means "today's
    // menu" at once — no retries that would leave the menu short for seconds.
    retry: false,
  });
  // For the ☰ menu: still asking, the read failed (e.g. the sharing migration
  // is not applied yet: the menu from before sharing, no error), or the answer.
  const access: MenuAccess = query.data ?? (query.isError ? "unavailable" : "loading");
  return { ...query, access };
}
