"use client";

/**
 * "My lists" — the tool's default screen (stage 2): every list the user is in,
 * across ALL their organizations (the ones they created and the ones shared
 * with them), by name. Each row shows how many items are left to buy; tapping
 * a row opens the list in place (no org switch). ＋ in the header creates one.
 *
 * TYPES (the user's own, decision 4A): each row carries its type's colour as a
 * stripe on its leading edge and the type's name under the list's; the
 * floating bar (ListsBar) has 🔍 (the search field opens at the TOP of this
 * screen) and 🏷 (the types row opens above the bar). While types are
 * unavailable (tables not migrated, or a read error) the rows have no stripe
 * and the bar no 🏷 — the lists always show.
 * The bar shows from the first frame — while loading, on an error, with no
 * lists yet — so it never moves (bar v2).
 */
import { useState, type ReactNode } from "react";
import { useI18n } from "@/i18n";
import { ChevronIcon } from "@/components/icons";
import { useShoppingLists } from "@/lib/query/useShoppingList";
import { useShoppingTypes } from "@/lib/query/useShoppingTypes";
import type { ListSummary, ListType } from "../logic";
import { typeColorClasses } from "../typeColors";
import { ListsBar, SearchRow, focusBarButton, type BarMode, type TypeFilter } from "./ShoppingBar";
import { AddButton, EmptyCard, LoadingAnnouncement, RetryButton, SKELETON } from "./shared";

export function MyListsScreen({
  onOpen,
  onCreate,
}: {
  onOpen: (id: string) => void;
  onCreate: () => void;
}) {
  const { t, locale } = useI18n();
  const { lists, isLoading, isError, refetch } = useShoppingLists();
  const typesQ = useShoppingTypes();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [mode, setMode] = useState<BarMode>("rest");
  /** One at a time: what closes stops filtering (search text, type filter). */
  function changeMode(next: BarMode) {
    if (mode === "search" && next !== "search") setSearch("");
    if (mode === "types" && next !== "types") setTypeFilter("all");
    setMode(next);
  }

  const needle = search.trim().toLocaleLowerCase(locale);
  const matchesType = (l: ListSummary) => {
    if (!typesQ.available || typeFilter === "all") return true;
    const type = typesQ.typeOf(l.id);
    return typeFilter === "none" ? type === null : type?.id === typeFilter;
  };
  const visible = lists.filter(
    (l) => (needle === "" || l.name.toLocaleLowerCase(locale).includes(needle)) && matchesType(l),
  );

  let content: ReactNode;
  if (isLoading) {
    content = (
      <>
        <LoadingAnnouncement />
        <ul className="flex flex-col gap-xs" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className={`h-16 ${SKELETON}`} />
          ))}
        </ul>
      </>
    );
  } else if (isError) {
    content = <EmptyCard titleKey="shopping.loadFailed" action={<RetryButton onRetry={refetch} />} />;
  } else {
    content =
      lists.length === 0 ? (
        // No lists yet — the bar below still shows (🏷 can create types now).
        <EmptyCard
          titleKey="shopping.noListsTitle"
          hintKey="shopping.noListsHint"
          action={<AddButton label={t("shopping.newList")} onClick={onCreate} />}
        />
      ) : visible.length === 0 ? (
        <p className="py-sm type-label text-muted">
          {t(needle === "" && typeFilter !== "all" ? "shopping.noListsOfType" : "shopping.noListMatches")}
        </p>
      ) : (
        <ul className="flex flex-col gap-xs">
          {visible.map((l) => (
            <li key={l.id}>
              <ListRow
                list={l}
                // undefined = types unavailable (no stripe); null = no type —
                // also while the types load, so the stripe is there at once.
                type={typesQ.available ? typesQ.typeOf(l.id) : typesQ.isPending ? null : undefined}
                onOpen={() => onOpen(l.id)}
              />
            </li>
          ))}
        </ul>
      );
  }

  return (
    <>
      {mode === "search" ? (
        // 🔍 opens the search field at the TOP of the screen (the bar stays).
        <div className="sticky top-sm z-30">
          <SearchRow
            placeholderKey="shopping.searchListsPlaceholder"
            value={search}
            onChange={setSearch}
            onClose={() => {
              changeMode("rest");
              focusBarButton("search");
            }}
          />
        </div>
      ) : null}

      {content}

      {/* The bottom dock — the list screen's `sticky bottom-sm` + `mt-auto`.
          Always there, from the first frame. */}
      <div className="sticky bottom-sm z-40 mt-auto flex shrink-0 flex-col items-center gap-xs">
        <ListsBar
          mode={mode}
          onModeChange={changeMode}
          types={typesQ.available ? typesQ.types : null}
          // isPending, not isLoading: offline it is paused, still "not known yet".
          typesLoading={typesQ.isPending}
          typeFilter={typeFilter}
          onTypeFilterChange={setTypeFilter}
        />
      </div>
    </>
  );
}

function ListRow({
  list,
  type,
  onOpen,
}: {
  list: ListSummary;
  /** The user's type for it; null = none; undefined = types unavailable. */
  type: ListType | null | undefined;
  onOpen: () => void;
}) {
  const { t, dir } = useI18n();
  const status =
    list.total === 0
      ? t("shopping.listEmpty")
      : list.toBuy === 0
        ? t("shopping.allBought")
        : list.toBuy === 1
          ? t("shopping.leftToBuyOne")
          : t("shopping.leftToBuyMany").replace("{count}", String(list.toBuy));

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-stretch gap-sm rounded-lg bg-card px-md py-sm text-start interactive motion-safe:active:scale-[0.99]"
    >
      {type !== undefined ? (
        // The type's colour as a stripe on the leading edge.
        <span aria-hidden="true" className={`w-1 shrink-0 rounded-pill ${typeColorClasses(type?.color).dot}`} />
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate type-heading text-ink">{list.name}</span>
        <span className="flex min-w-0 items-center gap-xs">
          {/* The count always shows whole (it is short); a long type name (up
              to 40 chars) is the one cut with "…" — it used to cut the count. */}
          <span className={`shrink-0 type-label ${list.toBuy > 0 ? "text-app-amber" : "text-muted"}`}>
            {status}
          </span>
          {type ? (
            <span className={`min-w-0 truncate rounded-pill px-xs type-caption ${typeColorClasses(type.color).chip}`}>
              {type.name}
            </span>
          ) : null}
        </span>
      </span>
      {/* A "forward" chevron: it points left in RTL, right in LTR. */}
      <ChevronIcon
        width={16}
        height={16}
        aria-hidden
        className="shrink-0 self-center text-muted"
        style={{ transform: dir === "rtl" ? undefined : "scaleX(-1)" }}
      />
    </button>
  );
}
