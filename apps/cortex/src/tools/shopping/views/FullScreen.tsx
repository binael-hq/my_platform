"use client";

/**
 * Shopping full screen (Standard §2 `views/FullScreen.tsx`, §8).
 *
 * Every list lives in its own org (ARCHITECTURE.md #38), but the screen no
 * longer depends on the ACTIVE org (stage 2):
 *   - (default)    → "My lists": every list the user is in, across their orgs,
 *                    with ＋ (new list) in the header
 *   - ?list=<id>   → that list, opened in place — no org switch, no reload; its
 *                    actions live in the floating bar (ShoppingBar)
 */
import { useState } from "react";
import type { ToolViewProps } from "@/tools";
import { useI18n } from "@/i18n";
import { useShoppingListById } from "@/lib/query/useShoppingList";
import { SHOPPING_ROUTE, useShoppingNav } from "../nav";
import { ListScreen } from "./ListScreen";
import { BarPlaceholder } from "./ShoppingBar";
import { MyListsScreen } from "./MyListsScreen";
import { NewListModal } from "./NewListModal";
import { EmptyCard, IconAddButton, LoadingAnnouncement, RetryButton, SKELETON, ToolHeader } from "./shared";

// userId/orgId arrive as props but are NOT sent to the action — the server
// derives identity from the session cookie.
export function FullScreen(_props: ToolViewProps) {
  const { t } = useI18n();
  const { listId, openList } = useShoppingNav();
  const [creating, setCreating] = useState(false);

  return (
    <>
      {listId ? (
        // Keyed by the list, so per-list state (search, open rows) resets.
        <OpenList key={listId} listId={listId} />
      ) : (
        <>
          <ToolHeader
            title={t("shopping.myListsTitle")}
            subtitle={t("shopping.name")}
            action={<IconAddButton label={t("shopping.newList")} onClick={() => setCreating(true)} />}
          />
          <MyListsScreen onOpen={openList} onCreate={() => setCreating(true)} />
        </>
      )}

      {creating ? (
        <NewListModal
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            openList(id);
          }}
        />
      ) : null}
    </>
  );
}

/** One list, by id: its header and the list screen. */
function OpenList({ listId }: { listId: string }) {
  const { t } = useI18n();
  const { list, isLoading, isError, refetch } = useShoppingListById(listId);

  return (
    <>
      <ToolHeader title={list ? list.name : t("shopping.name")} subtitle={list ? t("shopping.name") : undefined} />
      {isLoading || isError ? (
        <>
          {isLoading ? (
            <>
              <LoadingAnnouncement />
              <div className={`h-32 w-full ${SKELETON}`} aria-hidden="true" />
            </>
          ) : (
            <EmptyCard titleKey="shopping.loadFailed" action={<RetryButton onRetry={refetch} />} />
          )}
          {/* The bar from the first frame (bar v2): the same dock as ListScreen. */}
          <div className="sticky bottom-sm z-40 mt-auto flex shrink-0 flex-col items-center gap-xs">
            <BarPlaceholder />
          </div>
        </>
      ) : list ? (
        <ListScreen list={list} />
      ) : (
        // Not (or no longer) readable — e.g. its manager removed this person:
        // a calm screen with the way back, not an error (ARCHITECTURE.md #57).
        <EmptyCard
          titleKey="shopping.noAccessTitle"
          hintKey="shopping.noAccessHint"
          action={
            <a
              href={SHOPPING_ROUTE}
              className="flex min-h-11 items-center justify-center rounded-md bg-hairline px-md type-label text-ink interactive"
            >
              {t("shopping.backToLists")}
            </a>
          }
        />
      )}
    </>
  );
}
