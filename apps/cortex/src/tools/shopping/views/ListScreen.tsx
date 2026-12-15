"use client";

/**
 * The list screen: the items still to buy, then — under their own heading —
 * the items already checked off, each A–Z by name (stage 2). The list is read
 * by id, opened in place from "My lists" (no org switch). Rows follow orders'
 * product rows: the circle + name ticks / unticks the item; ✎ edits it inline;
 * ✕ is a two-tap delete.
 *
 * The floating bar (ShoppingBar) in the bottom dock is the screen's main place
 * for actions: ☰ (rename / type / clear bought / delete list, and — PR 5/5 —
 * invite / open links / members / leave; rename, delete and sharing only for
 * the list's managers, ARCHITECTURE.md #57), ＋ (the add row
 * opens above the bar), 🔍 (the search field opens at the TOP of the screen;
 * it filters by name or quantity) and ✓ (show / hide "Bought"). The bar never
 * changes shape (bar v2); this screen holds what is open (BarMode).
 *
 * Every write reconciles the shared items cache with `setQueryData`. Ticking is
 * optimistic (the row moves at once) and is put back if the write fails.
 */
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/i18n";
import { runIntentAction } from "@/cortex/actions";
import { CheckIcon } from "@/components/icons";
import { listItemsKey, useListItems } from "@/lib/query/useShoppingItems";
import { SHOPPING_LISTS_KEY } from "@/lib/query/useShoppingList";
import { ITEM_SUGGESTIONS_KEY, useItemSuggestions } from "@/lib/query/useItemSuggestions";
import { rememberItem, type Item, type ItemSuggestion, type List } from "../logic";
import { useShoppingTypes } from "@/lib/query/useShoppingTypes";
import { SearchRow, ShoppingBar, focusBarButton, type BarMode } from "./ShoppingBar";
import { ClearBoughtDialog, DeleteListDialog, RenameListModal } from "./ListDialogs";
import { ListTypeDialog } from "./TypeViews";
import { InviteDialog, LeaveListDialog, MembersDialog, OpenLinksDialog } from "./ShareDialogs";
import { useListSharing } from "@/lib/query/useShoppingSharing";
import { listMenuKeys } from "../share";
import { ItemForm } from "./ItemForm";
import {
  EmptyCard,
  LoadingAnnouncement,
  RetryButton,
  RowActions,
  SKELETON,
  WriteErrorBanner,
  type WriteErrorCode,
} from "./shared";

/** How long an armed "Delete?" waits for its second tap before it disarms. */
const CONFIRM_DELETE_MS = 5000;

export function ListScreen({ list }: { list: List }) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  // This list's items, A–Z (by id — the list may sit in any of the user's orgs).
  const {
    toBuy: allToBuy,
    bought: allBought,
    isLoading,
    isError,
    refetch,
  } = useListItems(list.id);
  const [editingId, setEditingId] = useState<string | null>(null);
  // The inline edit closes with the focus inside it: give it back to that
  // row's ✎, or it falls to the page.
  const editReturnId = useRef<string | null>(null);
  useEffect(() => {
    const id = editReturnId.current;
    if (editingId !== null || id === null) return;
    editReturnId.current = null;
    document
      .querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"] [data-row-edit]`)
      ?.focus();
  }, [editingId]);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  // An armed "Delete?" goes back to ✕ after a few seconds, or on a tap
  // anywhere but on it.
  useEffect(() => {
    if (confirmId === null) return;
    const timer = window.setTimeout(() => setConfirmId(null), CONFIRM_DELETE_MS);
    function onPointerDown(e: PointerEvent) {
      if (!(e.target as Element | null)?.closest?.("[data-confirm-delete]")) setConfirmId(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [confirmId]);
  const [writeError, setWriteError] = useState<WriteErrorCode | null>(null);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<BarMode>("rest");
  /** One at a time: closing the search drops its text. */
  function changeMode(next: BarMode) {
    if (mode === "search" && next !== "search") setSearch("");
    setMode(next);
  }
  const [showBought, setShowBought] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [clearingBought, setClearingBought] = useState(false);
  const [settingType, setSettingType] = useState(false);
  const [sharing, setSharing] = useState<"invite" | "openLinks" | "members" | "leave" | null>(null);
  // "List type" is offered only while types are available (tables migrated).
  const typesAvailable = useShoppingTypes().available;
  // Managers (members.manage in the list's org) also rename, delete and share;
  // members may leave while someone else stays (share.ts listMenuKeys). If the
  // sharing read fails, the menu is the one from before sharing, with no error.
  const { access } = useListSharing(list.id);
  const menu = new Set(listMenuKeys({ access, typesAvailable }));
  // Item memory: read as the list opens, so the add row's suggestions are
  // ready by the time ＋ is tapped (on a slow link the read takes seconds).
  useItemSuggestions(true);

  // The search filters both sections, by name or quantity, ignoring case.
  const needle = search.trim().toLocaleLowerCase(locale);
  const matches = (i: Item) =>
    needle === "" ||
    i.name.toLocaleLowerCase(locale).includes(needle) ||
    i.quantity.toLocaleLowerCase(locale).includes(needle);
  const toBuy = allToBuy.filter(matches);
  const bought = allBought.filter(matches);

  // Patch this list's items; "My lists" counts are refreshed when it is next shown.
  const patchCache = (fn: (prev: Item[]) => Item[]) => {
    queryClient.setQueryData<Item[]>(listItemsKey(list.id), (prev) => fn(prev ?? []));
    void queryClient.invalidateQueries({ queryKey: SHOPPING_LISTS_KEY });
  };

  async function addItem(draft: { name: string; quantity: string }): Promise<boolean> {
    setWriteError(null);
    const res = await runIntentAction("shopping.add_item", { listId: list.id, ...draft });
    if (!res.ok) {
      setWriteError(res.code);
      return false;
    }
    const { id, createdAt } = res.data as { id: string; createdAt: string };
    patchCache((prev) => [...prev, { id, ...draft, checked: false, createdAt }]);
    // The name joins the item memory at once (no re-read of every item).
    queryClient.setQueryData<ItemSuggestion[]>(ITEM_SUGGESTIONS_KEY, (prev) =>
      prev ? rememberItem(prev, draft.name, createdAt) : prev,
    );
    return true;
  }

  async function updateItem(
    id: string,
    draft: { name: string; quantity: string },
  ): Promise<WriteErrorCode | null> {
    const res = await runIntentAction("shopping.update_item", { id, ...draft });
    if (!res.ok) return res.code;
    patchCache((prev) => prev.map((i) => (i.id === id ? { ...i, ...draft } : i)));
    return null;
  }

  async function toggle(item: Item) {
    setWriteError(null);
    const checked = !item.checked;
    patchCache((prev) => prev.map((i) => (i.id === item.id ? { ...i, checked } : i)));
    const res = await runIntentAction("shopping.set_checked", { id: item.id, checked });
    if (!res.ok) {
      patchCache((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, checked: item.checked } : i)),
      );
      setWriteError(res.code);
    }
  }

  async function deleteItem(id: string) {
    setConfirmId(null);
    setWriteError(null);
    const res = await runIntentAction("shopping.delete_item", { id });
    if (!res.ok) {
      setWriteError(res.code);
      return;
    }
    patchCache((prev) => prev.filter((i) => i.id !== id));
  }

  function row(item: Item) {
    if (editingId === item.id) {
      return (
        <li key={item.id} className="py-sm">
          <ItemForm
            initial={{ name: item.name, quantity: item.quantity }}
            onSubmit={(draft) => updateItem(item.id, draft)}
            onClose={() => {
              editReturnId.current = item.id;
              setEditingId(null);
            }}
          />
        </li>
      );
    }
    return (
      <li key={item.id} data-item-id={item.id} className="flex items-center gap-sm py-sm">
        {/* The whole row (circle + name) ticks / unticks; ✎ and ✕ stay separate. */}
        <button
          type="button"
          aria-pressed={item.checked}
          aria-label={`${t(item.checked ? "shopping.uncheckItem" : "shopping.checkItem")}: ${item.name}`}
          onClick={() => void toggle(item)}
          // The tap area spans the row's full height (it was only the 24px
          // circle / text line); `-my-sm py-sm` keeps the look unchanged.
          className="-my-sm flex min-w-0 flex-1 items-center gap-sm self-stretch py-sm text-start interactive"
        >
          <span
            aria-hidden="true"
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
              item.checked ? "bg-app-amber text-on-fill" : "border-2 border-hairline"
            }`}
          >
            {item.checked ? <CheckIcon width={14} height={14} /> : null}
          </span>
          <span
            className={`min-w-0 flex-1 truncate type-heading ${
              item.checked ? "text-muted line-through" : "text-ink"
            }`}
          >
            {item.name}
          </span>
          {item.quantity ? (
            // Capped and cut with "…": a long quantity (up to 50 chars) pushed
            // the name to nothing and ran over the ✎ / ✕ and off the screen.
            <span className="max-w-[40%] shrink-0 truncate type-label text-muted">{item.quantity}</span>
          ) : null}
        </button>
        <RowActions
          itemName={item.name}
          onEdit={() => {
            setConfirmId(null);
            setEditingId(item.id);
          }}
          confirming={confirmId === item.id}
          onArmDelete={() => setConfirmId(item.id)}
          onConfirmDelete={() => void deleteItem(item.id)}
        />
      </li>
    );
  }

  return (
    <>
      <WriteErrorBanner code={writeError} />

      {mode === "search" ? (
        // 🔍 opens the search field at the TOP of the screen (the bar stays).
        <div className="sticky top-sm z-30">
          <SearchRow
            placeholderKey="shopping.searchPlaceholder"
            value={search}
            onChange={setSearch}
            onClose={() => {
              changeMode("rest");
              focusBarButton("search");
            }}
          />
        </div>
      ) : null}

      {isLoading ? (
        <>
          <LoadingAnnouncement />
          <ul className="flex flex-col divide-y divide-hairline" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex items-center gap-sm py-sm">
                <span className={`h-6 w-6 rounded-full ${SKELETON}`} />
                <span className={`h-5 w-40 ${SKELETON}`} />
              </li>
            ))}
          </ul>
        </>
      ) : isError ? (
        <EmptyCard titleKey="shopping.loadFailed" action={<RetryButton onRetry={refetch} />} />
      ) : allToBuy.length === 0 && allBought.length === 0 ? (
        <EmptyCard titleKey="shopping.emptyItemsTitle" hintKey="shopping.emptyItemsHint" />
      ) : needle !== "" && toBuy.length === 0 && (bought.length === 0 || !showBought) ? (
        <p className="py-sm type-label text-muted">{t("shopping.noMatches")}</p>
      ) : (
        <>
          {toBuy.length > 0 ? (
            <ul className="flex flex-col divide-y divide-hairline">{toBuy.map(row)}</ul>
          ) : needle === "" ? (
            <p className="py-sm type-label text-muted">{t("shopping.allBought")}</p>
          ) : null}
          {showBought && bought.length > 0 ? (
            <section className="flex flex-col gap-2xs pt-md">
              <h2 className="type-label text-muted">{t("shopping.boughtHeading")}</h2>
              <ul className="flex flex-col divide-y divide-hairline">{bought.map(row)}</ul>
            </section>
          ) : null}
        </>
      )}

      {/* The bottom dock — orders' `sticky bottom-sm` + `mt-auto`. */}
      <div className="sticky bottom-sm z-40 mt-auto flex shrink-0 flex-col items-center gap-xs">
        <ShoppingBar
          onAdd={addItem}
          mode={mode}
          onModeChange={changeMode}
          // Unknown until the items are read — the bar then shows no "0".
          boughtCount={isLoading || isError ? null : allBought.length}
          showBought={showBought}
          onToggleBought={() => setShowBought((v) => !v)}
          onRename={menu.has("rename") ? () => setRenaming(true) : undefined}
          onDelete={menu.has("delete") ? () => setDeleting(true) : undefined}
          onClearBought={() => setClearingBought(true)}
          onSetType={menu.has("type") ? () => setSettingType(true) : undefined}
          onInvite={menu.has("invite") ? () => setSharing("invite") : undefined}
          sharingLoading={menu.has("sharingLoading")}
          onOpenLinks={menu.has("openLinks") ? () => setSharing("openLinks") : undefined}
          onMembers={menu.has("members") ? () => setSharing("members") : undefined}
          onLeave={menu.has("leave") ? () => setSharing("leave") : undefined}
          toBuyNames={allToBuy.map((i) => i.name)}
        />
      </div>

      {renaming ? <RenameListModal list={list} onClose={() => setRenaming(false)} /> : null}
      {settingType ? <ListTypeDialog listId={list.id} onClose={() => setSettingType(false)} /> : null}
      {deleting ? <DeleteListDialog list={list} onClose={() => setDeleting(false)} /> : null}
      {sharing === "invite" ? <InviteDialog list={list} onClose={() => setSharing(null)} /> : null}
      {sharing === "openLinks" ? <OpenLinksDialog listId={list.id} onClose={() => setSharing(null)} /> : null}
      {sharing === "members" ? <MembersDialog listId={list.id} onClose={() => setSharing(null)} /> : null}
      {sharing === "leave" ? <LeaveListDialog list={list} onClose={() => setSharing(null)} /> : null}
      {clearingBought ? (
        <ClearBoughtDialog
          listId={list.id}
          boughtCount={allBought.length}
          onClose={() => setClearingBought(false)}
        />
      ) : null}
    </>
  );
}
