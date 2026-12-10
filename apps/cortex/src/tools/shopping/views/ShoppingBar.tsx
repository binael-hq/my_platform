"use client";

/**
 * The list's floating bar — the orders bar's chrome (translucent card, backdrop
 * blur), held by ListScreen's bottom dock (`sticky bottom-sm` + `mt-auto`), in
 * the tool's amber. It is the list's main place for actions. At rest:
 *
 *   ☰  menu    — opens above the bar: Rename list, List type (while types are
 *                available), Clear bought (asks first; disabled while nothing
 *                is bought), Delete list.
 *   ＋  add     — the bar itself turns into the add row: ✕ · name · quantity · +.
 *                It stays open until ✕, so items go in one after another (Enter
 *                adds too; the fields clear and focus returns to the name).
 *                ITEM MEMORY (stage 3): from 2 typed characters, up to 5 names
 *                from all my lists (bought ones too) open ABOVE the row — the
 *                bar itself is unchanged. A pick fills the name only and moves
 *                to the quantity; ↑/↓ + Enter pick by keyboard, Escape hides.
 *   🔍 search  — the bar turns into a search field filtering the list; ✕ clears
 *                it and folds back.
 *   ✓  bought  — shows / hides the "Bought" section, with how many are in it.
 *
 * Width: the rest bar hugs its buttons (`w-fit`, as in orders); the add and
 * search rows take `w-[min(100%,28rem)]`. NOT `w-full max-w-md`: in this design
 * system `md` is also a spacing step, so `max-w-md` resolves to 16px and crushed
 * the name field (the same trap the tasks form documents).
 *
 * The menu closes on any tap outside it or Escape — a document listener, not a
 * full-screen `fixed` scrim: backdrop-blur makes the bar the containing block
 * for fixed children, so such a scrim would cover only the bar.
 */
import { useEffect, useId, useRef, useState, type SVGProps } from "react";
import { createPortal } from "react-dom";
import { useI18n, type MessageKey } from "@/i18n";
import { CheckIcon, CloseIcon, MenuIcon, PlusIcon, SearchIcon } from "@/components/icons";
import { useItemSuggestions } from "@/lib/query/useItemSuggestions";
import {
  ITEM_NAME_MAX,
  QUANTITY_MAX,
  matchItemSuggestions,
  type ItemSuggestion,
  type ListType,
} from "../logic";
import { typeColorClasses } from "../typeColors";
import { ManageTypesDialog, TypeDot, TypeFormModal } from "./TypeViews";
import { BottomSheet, useBarVariant } from "./barVariant";

type Mode = "rest" | "add" | "search";

/** The bar's chrome without shape or alignment (the types row sets its own). */
const surface =
  "flex shrink-0 gap-2xs border border-hairline bg-card/70 p-2xs shadow-lifted backdrop-blur-md";
const capsule = `${surface} items-center rounded-pill`;
const iconButton =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full interactive motion-safe:active:scale-[0.97]";

export function ShoppingBar({
  onAdd,
  search,
  onSearchChange,
  boughtCount,
  showBought,
  onToggleBought,
  onRename,
  onDelete,
  onClearBought,
  onSetType,
  toBuyNames,
  onRequestAdd,
  adding,
}: {
  /** Resolves true when the item was added (the fields then clear). */
  onAdd: (draft: { name: string; quantity: string }) => Promise<boolean>;
  search: string;
  onSearchChange: (next: string) => void;
  boughtCount: number;
  showBought: boolean;
  onToggleBought: () => void;
  onRename: () => void;
  onDelete: () => void;
  /** "Clear bought" in the menu (asks first); disabled while nothing is bought. */
  onClearBought: () => void;
  /** "List type" in the menu — omitted while types are unavailable. */
  onSetType?: () => void;
  /** The list's items still to buy — never suggested again while adding. */
  toBuyNames: readonly string[];
  /** Explore (?bar=c): ＋ opens the add row at the TOP of the list instead. */
  onRequestAdd?: () => void;
  /** Explore (?bar=c): the top add row is open — ＋ stays lit. */
  adding?: boolean;
}) {
  const { t } = useI18n();
  const variant = useBarVariant();
  const [mode, setMode] = useState<Mode>(search !== "" ? "search" : "rest");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(e: PointerEvent) {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  if (mode === "add" && variant === "now") {
    return <AddRow onAdd={onAdd} onClose={() => setMode("rest")} toBuyNames={toBuyNames} />;
  }
  const addLit = mode === "add" || adding === true;

  if (mode === "search") {
    return (
      <SearchRow
        placeholderKey="shopping.searchPlaceholder"
        value={search}
        onChange={onSearchChange}
        onClose={() => {
          onSearchChange("");
          setMode("rest");
        }}
      />
    );
  }

  const rest = (
    <div className={`${capsule} w-fit`}>
      <div ref={menuRef} className="relative">
        {menuOpen ? (
          <div
            role="menu"
            className="absolute bottom-full start-0 z-50 mb-xs flex min-w-max flex-col rounded-lg border border-hairline bg-card p-2xs shadow-lifted"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onRename();
              }}
              className="rounded-md px-sm py-xs text-start type-label text-ink interactive"
            >
              {t("shopping.renameList")}
            </button>
            {onSetType ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onSetType();
                }}
                className="rounded-md px-sm py-xs text-start type-label text-ink interactive"
              >
                {t("shopping.listType")}
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              // Nothing bought = nothing to clear.
              disabled={boughtCount === 0}
              onClick={() => {
                setMenuOpen(false);
                onClearBought();
              }}
              className={`rounded-md px-sm py-xs text-start type-label text-ink interactive ${
                boughtCount === 0 ? "opacity-[var(--ds-disabled-opacity)]" : ""
              }`}
            >
              {t("shopping.clearBought")}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onDelete();
              }}
              className="rounded-md px-sm py-xs text-start type-label text-danger interactive"
            >
              {t("shopping.deleteList")}
            </button>
          </div>
        ) : null}
        <button
          type="button"
          aria-label={t("shopping.menu")}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
          className={`${iconButton} ${menuOpen ? "bg-app-amber/15 text-app-amber" : "text-muted"}`}
        >
          <MenuIcon width={18} height={18} />
        </button>
      </div>
      <span className="h-5 w-px shrink-0 bg-hairline" aria-hidden="true" />
      <button
        type="button"
        aria-label={t("shopping.addItem")}
        aria-expanded={variant === "now" ? undefined : addLit}
        onClick={() => (onRequestAdd ? onRequestAdd() : setMode(mode === "add" ? "rest" : "add"))}
        className={`${iconButton} bg-app-amber text-on-fill ${
          addLit ? "ring-2 ring-app-amber/40 ring-offset-2 ring-offset-card" : ""
        }`}
      >
        <PlusIcon width={18} height={18} />
      </button>
      <button
        type="button"
        aria-label={t("shopping.search")}
        onClick={() => setMode("search")}
        className={`${iconButton} text-muted`}
      >
        <SearchIcon width={18} height={18} />
      </button>
      <button
        type="button"
        aria-pressed={showBought}
        aria-label={t(showBought ? "shopping.hideBought" : "shopping.showBought")}
        disabled={boughtCount === 0}
        onClick={onToggleBought}
        className={`flex h-8 shrink-0 items-center gap-2xs rounded-pill px-sm type-label interactive motion-safe:active:scale-[0.97] ${
          boughtCount === 0
            ? "text-muted opacity-[var(--ds-disabled-opacity)]"
            : showBought
              ? "bg-app-amber/15 text-app-amber"
              : "text-muted"
        }`}
      >
        <CheckIcon width={16} height={16} aria-hidden />
        {t("shopping.boughtHeading")}
        <span dir="ltr">{boughtCount}</span>
      </button>
    </div>
  );

  const addRow = (wide: boolean) => (
    // In the sheet the suggestions open BELOW (above, they hid the title).
    <AddRow onAdd={onAdd} onClose={() => setMode("rest")} toBuyNames={toBuyNames} wide={wide} suggestBelow={wide} />
  );
  if (mode === "add" && variant === "a") {
    // (a) The add row ABOVE the bar; the bar stays as it is.
    return (
      <div className="flex w-full flex-col items-center gap-xs">
        {addRow(false)}
        {rest}
      </div>
    );
  }
  if (mode === "add" && variant === "b") {
    // (b) A bottom sheet with the add row; the bar stays under the scrim.
    return (
      <>
        {rest}
        <BottomSheet title={t("shopping.addItem")} onClose={() => setMode("rest")}>
          {addRow(true)}
        </BottomSheet>
      </>
    );
  }
  return rest;
}

/** ✕ · name · quantity · + — the bar as the add row. */
export function AddRow({
  onAdd,
  onClose,
  toBuyNames,
  wide,
  suggestBelow,
}: {
  onAdd: (draft: { name: string; quantity: string }) => Promise<boolean>;
  onClose: () => void;
  toBuyNames: readonly string[];
  /** Explore: full width (in a sheet / at the top of the list). */
  wide?: boolean;
  /** Explore (?bar=c): the row is at the top, so the suggestions open below. */
  suggestBelow?: boolean;
}) {
  const { t, locale } = useI18n();
  const nameRef = useRef<HTMLInputElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Item memory: names from all my lists, matched here while typing. Hidden
  // after a pick / Escape until the name is typed again; `active` is the
  // option the arrow keys are on (-1 = none).
  const memory = useItemSuggestions(true);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const suggestions = dismissed ? [] : matchItemSuggestions(memory, name, toBuyNames, locale);
  const open = suggestions.length > 0;
  const listboxId = useId();
  const optionId = (i: number) => `${listboxId}-${i}`;

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    const added = await onAdd({ name: trimmed, quantity: quantity.trim() });
    setSubmitting(false);
    if (added) {
      setName("");
      setQuantity("");
      setDismissed(false);
      setActive(-1);
    }
    nameRef.current?.focus();
  }

  /** A suggestion fills the NAME only; the quantity is typed next (it varies). */
  function pick(s: ItemSuggestion) {
    setName(s.name);
    setDismissed(true);
    setActive(-1);
    quantityRef.current?.focus();
  }

  function onNameKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = suggestions.length;
      // Down: next, wrapping to the first. Up: previous, wrapping to the last.
      setActive((i) => (e.key === "ArrowDown" ? (i + 1) % n : i <= 0 ? n - 1 : i - 1));
    } else if (e.key === "Enter" && active >= 0 && active < suggestions.length) {
      e.preventDefault(); // pick, don't add
      pick(suggestions[active]!);
    } else if (e.key === "Escape") {
      setDismissed(true);
      setActive(-1);
    }
  }

  return (
    <form onSubmit={submit} className={`${capsule} relative ${wide ? "w-full" : "w-[min(100%,28rem)]"}`}>
      {open ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={t("shopping.suggestions")}
          className={`absolute inset-x-0 z-50 flex flex-col rounded-lg border border-hairline bg-card p-2xs shadow-lifted ${
            suggestBelow ? "top-full mt-xs" : "bottom-full mb-xs"
          }`}
        >
          {suggestions.map((s, i) => (
            <li
              key={s.name}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              // Keep the focus in the name field while tapping an option.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => pick(s)}
              className={`cursor-pointer truncate rounded-md px-sm py-xs text-start type-label interactive ${
                i === active ? "bg-app-amber/15 text-app-amber" : "text-ink"
              }`}
            >
              {s.name}
            </li>
          ))}
        </ul>
      ) : null}
      <button
        type="button"
        aria-label={t("shopping.closeAdd")}
        onClick={onClose}
        className={`${iconButton} text-muted`}
      >
        <CloseIcon width={14} height={14} />
      </button>
      <input
        ref={nameRef}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setDismissed(false);
          setActive(-1);
        }}
        onKeyDown={onNameKeyDown}
        placeholder={t("shopping.addItemPlaceholder")}
        aria-label={t("shopping.itemName")}
        maxLength={ITEM_NAME_MAX}
        className="min-w-0 flex-1 bg-transparent px-xs py-2xs type-label text-ink outline-none placeholder:text-muted"
      />
      <span className="h-5 w-px shrink-0 bg-hairline" aria-hidden="true" />
      <input
        ref={quantityRef}
        type="text"
        value={quantity}
        onChange={(e) => setQuantity(e.target.value)}
        placeholder={t("shopping.quantityPlaceholder")}
        aria-label={t("shopping.quantity")}
        maxLength={QUANTITY_MAX}
        className="w-16 shrink-0 bg-transparent px-xs py-2xs type-label text-ink outline-none placeholder:text-muted"
      />
      <button
        type="submit"
        aria-label={t("shopping.addItem")}
        disabled={submitting || name.trim() === ""}
        className={`${iconButton} bg-app-amber text-on-fill`}
      >
        <PlusIcon width={18} height={18} />
      </button>
    </form>
  );
}

/**
 * The floating bar on "My lists" — the same chrome as the list's bar:
 *
 *   ☰  menu   — opens above the bar: "Manage types" (ManageTypesDialog —
 *               rename, recolour, delete). Only while types are available.
 *   🔍 search — the bar turns into a search row filtering the lists by name.
 *   🏷 types  — the bar turns into the types filter row: All / each of MY types
 *               / No type, and ＋ to create a type. Only while types are
 *               available (tables migrated); ✕ clears the filter.
 */
export function ListsBar({
  search,
  onSearchChange,
  types,
  typeFilter,
  onTypeFilterChange,
}: {
  search: string;
  onSearchChange: (next: string) => void;
  /** The user's types, or null while types are unavailable — then no 🏷. */
  types: readonly ListType[] | null;
  typeFilter: TypeFilter;
  onTypeFilterChange: (next: TypeFilter) => void;
}) {
  const { t } = useI18n();
  const variant = useBarVariant();
  const [mode, setMode] = useState<"rest" | "search" | "types">(
    search !== "" ? "search" : typeFilter !== "all" ? "types" : "rest",
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [managing, setManaging] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // The menu closes on a tap outside it or Escape (same as the list's bar).
  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(e: PointerEvent) {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  if (mode === "search") {
    return (
      <SearchRow
        placeholderKey="shopping.searchListsPlaceholder"
        value={search}
        onChange={onSearchChange}
        onClose={() => {
          onSearchChange("");
          setMode("rest");
        }}
      />
    );
  }
  if (mode === "types" && types && variant === "now") {
    return (
      <TypeFilterRow
        types={types}
        value={typeFilter}
        onChange={onTypeFilterChange}
        onClose={() => {
          onTypeFilterChange("all");
          setMode("rest");
        }}
      />
    );
  }
  const closeTypes = () => {
    onTypeFilterChange("all");
    setMode("rest");
  };
  const typesLit = mode === "types" || typeFilter !== "all";
  const rest = (
    <div className={`${capsule} w-fit`}>
      {types ? (
        <>
          <div ref={menuRef} className="relative">
            {menuOpen ? (
              <div
                role="menu"
                className="absolute bottom-full start-0 z-50 mb-xs flex min-w-max flex-col rounded-lg border border-hairline bg-card p-2xs shadow-lifted"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setManaging(true);
                  }}
                  className="rounded-md px-sm py-xs text-start type-label text-ink interactive"
                >
                  {t("shopping.manageTypes")}
                </button>
              </div>
            ) : null}
            <button
              type="button"
              aria-label={t("shopping.menu")}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className={`${iconButton} ${menuOpen ? "bg-app-amber/15 text-app-amber" : "text-muted"}`}
            >
              <MenuIcon width={18} height={18} />
            </button>
          </div>
          <span className="h-5 w-px shrink-0 bg-hairline" aria-hidden="true" />
        </>
      ) : null}
      {/* PORTALLED out of the bar: its backdrop-blur would make it the
          containing block of the dialog's `fixed inset-0` scrim. */}
      {managing && typeof document !== "undefined"
        ? createPortal(<ManageTypesDialog onClose={() => setManaging(false)} />, document.body)
        : null}
      <button
        type="button"
        aria-label={t("shopping.searchLists")}
        onClick={() => setMode("search")}
        className={`${iconButton} text-muted`}
      >
        <SearchIcon width={18} height={18} />
      </button>
      {types && variant !== "c" ? (
        <button
          type="button"
          aria-label={t("shopping.filterByType")}
          aria-expanded={variant === "now" ? undefined : mode === "types"}
          onClick={() => setMode(mode === "types" ? "rest" : "types")}
          className={`${iconButton} ${typesLit && variant !== "now" ? "bg-app-amber/15 text-app-amber" : "text-muted"}`}
        >
          <TagIcon width={18} height={18} />
        </button>
      ) : null}
    </div>
  );

  if (mode === "types" && types && variant === "a") {
    // (a) The types row ABOVE the bar; the bar stays, 🏷 lit.
    return (
      <div className="flex w-full flex-col items-center gap-xs">
        <TypeFilterRow types={types} value={typeFilter} onChange={onTypeFilterChange} onClose={closeTypes} />
        {rest}
      </div>
    );
  }
  if (mode === "types" && types && variant === "b") {
    // (b) A bottom sheet with the types; closing keeps the choice (🏷 stays lit).
    return (
      <>
        {rest}
        <BottomSheet title={t("shopping.filterByType")} onClose={() => setMode("rest")}>
          <TypeFilterRow bare types={types} value={typeFilter} onChange={onTypeFilterChange} onClose={closeTypes} />
        </BottomSheet>
      </>
    );
  }
  return rest;
}

/** "All" / one type / "No type" — the lists filter on "My lists". */
export type TypeFilter = "all" | "none" | string;

/**
 * ✕ · All · each type · No type · ＋ — the bar as the types filter row. The
 * chips wrap onto more lines when there are many (never cut off); ＋ creates a
 * type (NewTypeModal).
 */
export function TypeFilterRow({
  types,
  value,
  onChange,
  onClose,
  bare,
}: {
  types: readonly ListType[];
  value: TypeFilter;
  onChange: (next: TypeFilter) => void;
  /** ✕ — clear and close. Explore (?bar=c, always shown): none. */
  onClose?: () => void;
  /** Explore: no floating chrome (in a sheet / at the top of the screen). */
  bare?: boolean;
}) {
  const { t } = useI18n();
  const [creating, setCreating] = useState(false);
  const chip = (active: boolean, filled: string) =>
    `flex h-8 shrink-0 items-center gap-2xs rounded-pill px-sm type-label interactive motion-safe:active:scale-[0.97] ${
      active ? filled : "text-ink"
    }`;

  return (
    // The chips WRAP onto more lines (a sideways scroll cut the last chip at
    // the ＋). So the capsule is rounded-xl, not a pill: one line looks the
    // same (40px tall), two lines still look like one floating surface.
    // ✕ and ＋ stay on the first line (items-start).
    <div className={bare ? "flex w-full items-start gap-2xs" : `${surface} w-[min(100%,28rem)] items-start rounded-xl`}>
      {onClose ? (
        <button
          type="button"
          aria-label={t("shopping.closeTypeFilter")}
          onClick={onClose}
          className={`${iconButton} text-muted`}
        >
          <CloseIcon width={14} height={14} />
        </button>
      ) : null}
      <div role="radiogroup" aria-label={t("shopping.filterByType")} className="flex min-w-0 flex-1 flex-wrap gap-2xs">
        <button
          type="button"
          role="radio"
          aria-checked={value === "all"}
          onClick={() => onChange("all")}
          className={chip(value === "all", "bg-app-amber text-on-fill")}
        >
          {t("shopping.allTypes")}
        </button>
        {types.map((ty) => (
          <button
            key={ty.id}
            type="button"
            role="radio"
            aria-checked={value === ty.id}
            onClick={() => onChange(ty.id)}
            className={chip(value === ty.id, typeColorClasses(ty.color).filled)}
          >
            {value === ty.id ? null : <TypeDot color={ty.color} size="h-2.5 w-2.5" />}
            {ty.name}
          </button>
        ))}
        {types.length > 0 ? (
          <button
            type="button"
            role="radio"
            aria-checked={value === "none"}
            onClick={() => onChange("none")}
            className={chip(value === "none", typeColorClasses(null).filled)}
          >
            {t("shopping.noType")}
          </button>
        ) : null}
      </div>
      <button
        type="button"
        aria-label={t("shopping.newType")}
        onClick={() => setCreating(true)}
        className={`${iconButton} bg-app-amber text-on-fill`}
      >
        <PlusIcon width={16} height={16} />
      </button>
      {/* PORTALLED out of the bar: its backdrop-blur would make it the
          containing block of the modal's `fixed inset-0` scrim. */}
      {creating && typeof document !== "undefined"
        ? createPortal(
            <TypeFormModal
              onClose={() => setCreating(false)}
              onSaved={(created) => {
                setCreating(false);
                onChange(created.id);
              }}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

/** A tag (🏷) in the app icon set's style — stroke, currentColor. Local to the
 * tool: nothing else needs it yet. */
function TagIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable={false}
      {...props}
    >
      <path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7a1 1 0 0 1 .7.3l7.6 7.6a1 1 0 0 1 0 1.4l-7.7 7.7a1 1 0 0 1-1.4 0l-7.6-7.6a1 1 0 0 1-.3-.7Z" />
      <circle cx="8" cy="8" r="1.4" />
    </svg>
  );
}

/** 🔍 · field · ✕ — the bar as a search row (filters as you type). */
function SearchRow({
  placeholderKey,
  value,
  onChange,
  onClose,
}: {
  placeholderKey: MessageKey;
  value: string;
  onChange: (next: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <label className={`${capsule} w-[min(100%,28rem)] ps-sm text-muted`}>
      <SearchIcon width={16} height={16} aria-hidden className="shrink-0" />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t(placeholderKey)}
        aria-label={t(placeholderKey)}
        className="min-w-0 flex-1 bg-transparent py-2xs type-label text-ink outline-none placeholder:text-muted"
      />
      <button
        type="button"
        aria-label={t("shopping.closeSearch")}
        onClick={onClose}
        className={`${iconButton} text-muted`}
      >
        <CloseIcon width={14} height={14} />
      </button>
    </label>
  );
}
