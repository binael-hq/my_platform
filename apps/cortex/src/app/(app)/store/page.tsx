/**
 * The store (ARCHITECTURE.md #77) — "+" at the end of the tool row. Server
 * wrapper: THE access boundary for this route is requireSession() here, like
 * every page in the group. The store's data (spaces, what is installed where)
 * comes from server actions that re-derive identity themselves.
 */
import { requireSession } from "@/lib/session";
import { StoreView } from "./StoreView";

export default async function StorePage() {
  await requireSession();
  return <StoreView />;
}
