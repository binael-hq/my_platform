"use client";

/**
 * The shopping bars — the orders bar's chrome (translucent card, backdrop
 * blur), held by each screen's bottom dock (`sticky bottom-sm` + `mt-auto`), in
 * the tool's amber.
 *
 * THE BAR NEVER CHANGES SHAPE (bar v2). What a button opens appears ELSEWHERE
 * and the button stays lit (aria-expanded) while it is open:
 *   ＋ add, 🏷 types — a row ABOVE the bar (in the dock);
 *   🔍 search       — a field at the TOP of the screen (the screen renders it).
 * One at a time: the SCREEN holds the mode (BarMode). Opening another one, or
 * tapping the lit button again, closes the open one and drops what it did
 * (the search text, the type filter). ✕ in a row does the same and puts the
 * focus back on its bar button.
 *
 * STABLE FROM THE FIRST FRAME: the screens show the bar while they load, the
 * type buttons (☰ / 🏷 on "My lists") are there — disabled — until the types
 * arrive (they are read after the lists), and the bought count keeps its room
 * before the number is known. Only when types are really unavailable (not
 * migrated, read error) do ☰ / 🏷 go.
 *
 * Every button in the bars and their rows is at least 44×44px to tap.
 *
 * The list's bar: ☰ (rename / type / clear bought / delete list) · ＋ · 🔍 ·
 * ✓ bought (show / hide, with how many). "My lists": ☰ (manage types) · 🔍 · 🏷.
 *
 * ADD ROW: ✕ · name · quantity · +, open until ✕ (Enter adds; the fields clear).
 * ITEM MEMORY: from 2 typed characters, up to 5 names from all my lists open
 * above the row. A pick fills the name only and moves to the quantity; ↑/↓ +
 * Enter pick by keyboard, Escape hides.
 *
 * Widths: the bar hugs its buttons (`w-fit`); the rows take
 * `w-[min(100%,28rem)]`. NOT `w-full max-w-md`: in this design system `md` is
 * also a spacing step, so `max-w-md` resolves to 16px.
 *
 * The ☰ menu closes on any tap outside it or Escape — a document listener, not
 * a full-screen `fixed` scrim: backdrop-blur makes the bar the containing block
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

/** What a bar has open. Held by the SCREEN — the search field is at its top. */
export type BarMode = "rest" | "add" | "search" | "types";

/** Back on a bar button once the row it opened closes (the row's ✕ is gone). */
export function focusBarButton(kind: "add" | "search" | "types") {
  document.querySelector<HTMLElement>(`[data-bar-button="${kind}"]`)?.focus();
}

/**
 * The ☰ menu's open state and keyboard focus (both bars): opening moves the
 * focus to the first enabled item; ↑ / ↓ / Home / End move between items;
 * Escape closes it and puts the focus back on ☰; a tap outside closes it.
 * `choose(action)` returns focus to ☰ BEFORE the action, so a dialog the
 * action opens returns the focus there when it closes.
 */
function useMenu() {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const items = () => [
      ...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []),
    ];
    items()[0]?.focus();
    function onPointerDown(e: PointerEvent) {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
        return;
      }
      const list = items();
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (i === -1 || list.length === 0) return;
      const to =
        e.key === "ArrowDown"
          ? (i + 1) % list.length
          : e.key === "ArrowUp"
            ? (i - 1 + list.length) % list.length
            : e.key === "Home"
              ? 0
              : e.key === "End"
                ? list.length - 1
                : null;
      if (to !== null) {
        e.preventDefault();
        list[to]?.focus();
      } else if (e.key === "Tab") {
        // The focused item is about to go: put the focus back on ☰ first.
        e.preventDefault();
        buttonRef.current?.focus();
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const choose = (action: () => void) => {
    buttonRef.current?.focus();
    setOpen(false);
    action();
  };
  return { open, setOpen, menuRef, buttonRef, choose };
}

/** The bar's chrome without shape or alignment (the types row sets its own). */
const surface =
  "flex shrink-0 gap-2xs border border-hairline bg-card/70 p-2xs shadow-lifted backdrop-blur-md";
const capsule = `${surface} items-center rounded-pill`;
/** 44×44px — the smallest comfortable tap target (it was 32px). */
const iconButton =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-full interactive motion-safe:active:scale-[0.97]";
/** A bar button whose row / field is open. */
const lit = "bg-app-amber/15 text-app-amber";
/** ＋ is already filled: open, it gets a ring instead. */
const litRing = "ring-2 ring-app-amber/40 ring-offset-2 ring-offset-card";
const disabledLook = "opacity-[var(--ds-disabled-opacity)]";

export function ShoppingBar({
  onAdd,
  mode,
  onModeChange,
  boughtCount,
  showBought,
  onToggleBought,
  onRename,
  onDelete,
  onClearBought,
  onSetType,
  toBuyNames,
  disabled,
}: {
  /** Resolves true when the item was added (the fields then clear). */
  onAdd: (draft: { name: string; quantity: string }) => Promise<boolean>;
  /** What is open — the screen holds it (the search field is at its top). */
  mode: BarMode;
  onModeChange: (next: BarMode) => void;
  /** How many are bought; null while the items are still loading (no "0" then). */
  boughtCount: number | null;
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
  /** The same bar, not yet usable — while the list itself loads (BarPlaceholder). */
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const { open: menuOpen, setOpen: setMenuOpen, menuRef, buttonRef: menuButtonRef, choose } = useMenu();
  // Nothing bought — or not known yet — means nothing to show or clear.
  const noBought = boughtCount === null || boughtCount === 0;
  const toggle = (m: "add" | "search") => {
    if (mode !== m) return onModeChange(m);
    // Closing by its own button: the row goes, the focus stays on the button
    // (iOS does not focus a tapped button by itself).
    onModeChange("rest");
    focusBarButton(m);
  };

  const bar = (
    <div className={`${capsule} w-fit`}>
      <div ref={menuRef} className="relative">
        {menuOpen ? (
          <div
            role="menu"
            aria-label={t("shopping.menu")}
            className="absolute bottom-full start-0 z-50 mb-xs flex min-w-max flex-col rounded-lg border border-hairline bg-card p-2xs shadow-lifted"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => choose(onRename)}
              className="flex min-h-11 items-center rounded-md px-sm text-start type-label text-ink interactive"
            >
              {t("shopping.renameList")}
            </button>
            {onSetType ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => choose(onSetType)}
                className="flex min-h-11 items-center rounded-md px-sm text-start type-label text-ink interactive"
              >
                {t("shopping.listType")}
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              // Nothing bought = nothing to clear.
              disabled={noBought}
              onClick={() => choose(onClearBought)}
              className={`flex min-h-11 items-center rounded-md px-sm text-start type-label text-ink interactive ${
                noBought ? disabledLook : ""
              }`}
            >
              {t("shopping.clearBought")}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => choose(onDelete)}
              className="flex min-h-11 items-center rounded-md px-sm text-start type-label text-danger interactive"
            >
              {t("shopping.deleteList")}
            </button>
          </div>
        ) : null}
        <button
          ref={menuButtonRef}
          type="button"
          aria-label={t("shopping.menu")}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          disabled={disabled}
          onClick={() => setMenuOpen((v) => !v)}
          className={`${iconButton} ${menuOpen ? lit : "text-muted"}`}
        >
          <MenuIcon width={18} height={18} />
        </button>
      </div>
      <span className="h-5 w-px shrink-0 bg-hairline" aria-hidden="true" />
      <button
        type="button"
        disabled={disabled}
        data-bar-button="add"
        aria-label={t("shopping.addItem")}
        aria-expanded={mode === "add"}
        onClick={() => toggle("add")}
        className={`${iconButton} bg-app-amber text-on-fill ${mode === "add" ? litRing : ""}`}
      >
        <PlusIcon width={18} height={18} />
      </button>
      <button
        type="button"
        disabled={disabled}
        data-bar-button="search"
        aria-label={t("shopping.search")}
        aria-expanded={mode === "search"}
        onClick={() => toggle("search")}
        className={`${iconButton} ${mode === "search" ? lit : "text-muted"}`}
      >
        <SearchIcon width={18} height={18} />
      </button>
      <button
        type="button"
        aria-pressed={showBought}
        aria-label={t(showBought ? "shopping.hideBought" : "shopping.showBought")}
        disabled={noBought}
        onClick={onToggleBought}
        className={`flex h-11 shrink-0 items-center gap-2xs rounded-pill px-sm type-label interactive motion-safe:active:scale-[0.97] ${
          noBought ? `text-muted ${disabledLook}` : showBought ? lit : "text-muted"
        }`}
      >
        <CheckIcon width={16} height={16} aria-hidden />
        {t("shopping.boughtHeading")}
        {/* No number until the items are read — never a wrong "0" — but its
            room is kept (invisible "0"), so the bar does not grow when it comes. */}
        <span dir="ltr" className={`tabular-nums ${boughtCount === null ? "invisible" : ""}`}>
          {boughtCount ?? 0}
        </span>
      </button>
    </div>
  );

  return (
    // The add row opens ABOVE the bar; the bar stays as it is, ＋ lit. The
    // wrapper is always there: the bar must not remount when the row comes
    // or goes (a remount would drop the focus from its button).
    <div className="flex w-full flex-col items-center gap-xs">
      {mode === "add" ? (
        <AddRow
          onAdd={onAdd}
          toBuyNames={toBuyNames}
          onClose={() => {
            onModeChange("rest");
            focusBarButton("add");
          }}
        />
      ) : null}
      {bar}
    </div>
  );
}

/** The list's bar while the list itself is read — same size, nothing usable. */
export function BarPlaceholder() {
  const noop = () => {};
  return (
    <ShoppingBar
      disabled
      onAdd={async () => false}
      mode="rest"
      onModeChange={noop}
      boughtCount={null}
      showBought
      onToggleBought={noop}
      onRename={noop}
      onDelete={noop}
      onClearBought={noop}
      toBuyNames={[]}
    />
  );
}

/** ✕ · name · quantity · + — the add row, above the bar. */
function AddRow({
  onAdd,
  onClose,
  toBuyNames,
}: {
  onAdd: (draft: { name: string; quantity: string }) => Promise<boolean>;
  onClose: () => void;
  toBuyNames: readonly string[];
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
    <form onSubmit={submit} className={`${capsule} relative w-[min(100%,28rem)]`}>
      {open ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={t("shopping.suggestions")}
          className="absolute inset-x-0 bottom-full z-50 mb-xs flex flex-col rounded-lg border border-hairline bg-card p-2xs shadow-lifted"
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
              className={`flex min-h-11 cursor-pointer items-center truncate rounded-md px-sm text-start type-label interactive ${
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
 *               rename, recolour, delete).
 *   🔍 search — the search field opens at the TOP of the screen (the screen).
 *   🏷 types  — the types filter row opens ABOVE the bar: All / each of MY
 *               types / No type, and ＋ to create a type.
 * ☰ and 🏷 are there, disabled, while the types load; they go only when types
 * are unavailable (tables not migrated, read error).
 */
export function ListsBar({
  mode,
  onModeChange,
  types,
  typesLoading,
  typeFilter,
  onTypeFilterChange,
}: {
  mode: BarMode;
  onModeChange: (next: BarMode) => void;
  /** The user's types, or null while they are not (yet) available. */
  types: readonly ListType[] | null;
  /** The types are still being read — ☰ / 🏷 keep their place, disabled. */
  typesLoading: boolean;
  typeFilter: TypeFilter;
  onTypeFilterChange: (next: TypeFilter) => void;
}) {
  const { t } = useI18n();
  const [managing, setManaging] = useState(false);
  // Same menu behaviour as the list's bar (useMenu).
  const { open: menuOpen, setOpen: setMenuOpen, menuRef, buttonRef: menuButtonRef, choose } = useMenu();
  const showTypes = types !== null || typesLoading;
  const typesReady = types !== null;
  const toggle = (m: "search" | "types") => {
    if (mode !== m) return onModeChange(m);
    onModeChange("rest");
    focusBarButton(m);
  };

  const bar = (
    <div className={`${capsule} w-fit`}>
      {showTypes ? (
        <>
          <div ref={menuRef} className="relative">
            {menuOpen ? (
              <div
                role="menu"
                aria-label={t("shopping.menu")}
                className="absolute bottom-full start-0 z-50 mb-xs flex min-w-max flex-col rounded-lg border border-hairline bg-card p-2xs shadow-lifted"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => choose(() => setManaging(true))}
                  className="flex min-h-11 items-center rounded-md px-sm text-start type-label text-ink interactive"
                >
                  {t("shopping.manageTypes")}
                </button>
              </div>
            ) : null}
            <button
              ref={menuButtonRef}
              type="button"
              aria-label={t("shopping.menu")}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              disabled={!typesReady}
              onClick={() => setMenuOpen((v) => !v)}
              className={`${iconButton} ${menuOpen ? lit : "text-muted"} ${typesReady ? "" : disabledLook}`}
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
        data-bar-button="search"
        aria-label={t("shopping.searchLists")}
        aria-expanded={mode === "search"}
        onClick={() => toggle("search")}
        className={`${iconButton} ${mode === "search" ? lit : "text-muted"}`}
      >
        <SearchIcon width={18} height={18} />
      </button>
      {showTypes ? (
        <button
          type="button"
          data-bar-button="types"
          aria-label={t("shopping.filterByType")}
          aria-expanded={mode === "types"}
          disabled={!typesReady}
          onClick={() => toggle("types")}
          className={`${iconButton} ${mode === "types" ? lit : "text-muted"} ${typesReady ? "" : disabledLook}`}
        >
          <TagIcon width={18} height={18} />
        </button>
      ) : null}
    </div>
  );

  return (
    // The types row opens ABOVE the bar; the bar stays as it is, 🏷 lit. The
    // wrapper is always there, so the bar never remounts (see ShoppingBar).
    <div className="flex w-full flex-col items-center gap-xs">
      {mode === "types" && types ? (
        <TypeFilterRow
          types={types}
          value={typeFilter}
          onChange={onTypeFilterChange}
          onClose={() => {
            onModeChange("rest");
            focusBarButton("types");
          }}
        />
      ) : null}
      {bar}
    </div>
  );
}

/** "All" / one type / "No type" — the lists filter on "My lists". */
export type TypeFilter = "all" | "none" | string;

/**
 * ✕ · All · each type · No type · ＋ — the types filter row, above the bar. The
 * chips wrap onto more lines when there are many (never cut off); ＋ creates a
 * type (NewTypeModal).
 */
function TypeFilterRow({
  types,
  value,
  onChange,
  onClose,
}: {
  types: readonly ListType[];
  value: TypeFilter;
  onChange: (next: TypeFilter) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [creating, setCreating] = useState(false);
  const chip = (active: boolean, filled: string) =>
    `flex h-11 min-w-11 shrink-0 items-center justify-center gap-2xs rounded-pill px-sm type-label interactive motion-safe:active:scale-[0.97] ${
      active ? filled : "text-ink"
    }`;

  return (
    // The chips WRAP onto more lines (a sideways scroll cut the last chip at
    // the ＋). So the capsule is rounded-xl, not a pill: one line looks the
    // same, two lines still look like one floating surface.
    // ✕ and ＋ stay on the first line (items-start).
    <div className={`${surface} w-[min(100%,28rem)] items-start rounded-xl`}>
      <button
        type="button"
        aria-label={t("shopping.closeTypeFilter")}
        onClick={onClose}
        className={`${iconButton} text-muted`}
      >
        <CloseIcon width={14} height={14} />
      </button>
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

/** 🔍 · field · ✕ — the search field at the TOP of a screen (filters as you type). */
export function SearchRow({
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
    <label className={`${capsule} w-full ps-sm text-muted`}>
      <SearchIcon width={16} height={16} aria-hidden className="shrink-0" />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        // Escape closes the search, like the other rows and the dialogs.
        onKeyDown={(e) => {
          if (e.key === "Escape" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onClose();
          }
        }}
        placeholder={t(placeholderKey)}
        aria-label={t(placeholderKey)}
        // Our ✕ closes; the browser's own clear (×) would be a second one.
        className="min-w-0 flex-1 bg-transparent py-2xs type-label text-ink outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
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
