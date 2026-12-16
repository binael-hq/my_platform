"use client";

/**
 * The tools' floating bottom bar — ONE implementation shared by the tools
 * (ARCHITECTURE.md #52). A tool composes it from small parts:
 *
 *   <FloatingBar label=…>            the translucent pill (sticky at the bottom,
 *                                    or `docked` inside a dock the screen owns)
 *     <BarMenu …/>                   ☰ + the small menu above the bar
 *     <BarDivider/>                  the hairline between ☰ and the rest
 *     <BarSegments …/>  or  <BarSearch …/>  or  <BarIconButton …/>s
 *   </FloatingBar>
 *
 * SIZE: "md" (32px buttons — the default) or "lg" (44px — shopping, whose bar
 * is its main place to work). Rows a tool opens next to the bar (shopping's add
 * row, search field) take the same chrome from `BAR_SURFACE` / `BAR_CAPSULE`.
 *
 * Chrome: `sticky bottom-sm` + `mt-auto`, translucent card, backdrop blur — see
 * tasks' FilterBar header for why sticky, not fixed. Each tool passes its own
 * accent (`BarAccent`); class names are spelled out in full below so Tailwind
 * keeps them.
 *
 * THE MENU closes on a tap anywhere outside it or on Escape (a document
 * listener, the shopping bar's approach — NOT a full-screen `fixed` scrim: the
 * bar's backdrop-blur makes it the containing block for fixed children, so such
 * a scrim covered only the bar). Keyboard: opening focuses the first item;
 * ↑ / ↓ / Home / End move; Escape or Tab returns the focus to ☰.
 *
 * Text is passed in already translated — the bar knows no tool's keys.
 */
import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { CloseIcon, MenuIcon, SearchIcon } from "@/components/icons";

export type BarAccent = "coral" | "teal" | "green" | "amber" | "violet" | "blue";
/** "md" = 32px buttons (default); "lg" = 44px, the smallest comfortable tap. */
export type BarSize = "md" | "lg";

/** Full class strings per accent (Tailwind needs literal names). `ring` marks a
 * filled button whose row is open. */
export const BAR_ACCENTS: Record<BarAccent, { lit: string; fill: string; ring: string }> = {
  coral: {
    lit: "bg-app-coral/15 text-app-coral",
    fill: "bg-app-coral text-on-fill",
    ring: "ring-2 ring-app-coral/40 ring-offset-2 ring-offset-card",
  },
  teal: {
    lit: "bg-app-teal/15 text-app-teal",
    fill: "bg-app-teal text-on-fill",
    ring: "ring-2 ring-app-teal/40 ring-offset-2 ring-offset-card",
  },
  green: {
    lit: "bg-app-green/15 text-app-green",
    fill: "bg-app-green text-on-fill",
    ring: "ring-2 ring-app-green/40 ring-offset-2 ring-offset-card",
  },
  amber: {
    lit: "bg-app-amber/15 text-app-amber",
    fill: "bg-app-amber text-on-fill",
    ring: "ring-2 ring-app-amber/40 ring-offset-2 ring-offset-card",
  },
  violet: {
    lit: "bg-app-violet/15 text-app-violet",
    fill: "bg-app-violet text-on-fill",
    ring: "ring-2 ring-app-violet/40 ring-offset-2 ring-offset-card",
  },
  blue: {
    lit: "bg-app-blue/15 text-app-blue",
    fill: "bg-app-blue text-on-fill",
    ring: "ring-2 ring-app-blue/40 ring-offset-2 ring-offset-card",
  },
};

/** The bar's chrome without shape or alignment (a wrapping row sets its own). */
export const BAR_SURFACE =
  "flex shrink-0 gap-2xs border border-hairline bg-card/70 p-2xs shadow-lifted backdrop-blur-md";
/** The same chrome as a one-line pill. */
export const BAR_CAPSULE = `${BAR_SURFACE} items-center rounded-pill`;
const PILL = `${BAR_CAPSULE} w-fit`;
const ICON_BUTTON: Record<BarSize, string> = {
  md: "flex h-8 w-8 shrink-0 items-center justify-center rounded-full interactive motion-safe:active:scale-[0.97]",
  lg: "flex h-11 w-11 shrink-0 items-center justify-center rounded-full interactive motion-safe:active:scale-[0.97]",
};
const MENU_ITEM: Record<BarSize, string> = {
  md: "rounded-md px-sm py-xs text-start type-label interactive",
  lg: "flex min-h-11 items-center rounded-md px-sm text-start type-label interactive",
};

/**
 * The pill. Sticky at the bottom of the tool's scroll area by default; `docked`
 * when the screen already holds it in its own sticky dock (orders keeps its
 * "To order (X)" button right above the bar that way) — then it renders a plain
 * <div> exactly like before.
 */
export function FloatingBar({
  label,
  docked = false,
  children,
}: {
  /** The landmark name (a <nav>). Omit for a docked bar. */
  label?: string;
  docked?: boolean;
  children: ReactNode;
}) {
  if (docked) return <div className={`max-w-full ${PILL}`}>{children}</div>;
  // `max-w-full` (#73): the capsule never grows past the screen's content
  // column, so it keeps the same side margin as the content even on a narrow
  // phone. When the sections don't fit, BarSegments scrolls inside it.
  return (
    <nav aria-label={label} className={`sticky bottom-sm z-40 mt-auto max-w-full self-center ${PILL}`}>
      {children}
    </nav>
  );
}

export function BarDivider() {
  return <span className="h-5 w-px shrink-0 bg-hairline" aria-hidden="true" />;
}

export interface BarMenuItem {
  /** Stable key (the tool's i18n key is fine). */
  key: string;
  label: string;
  onSelect: () => void;
  danger?: boolean;
  /** Shown but not usable (dimmed, skipped by the arrow keys). */
  disabled?: boolean;
}

/** ☰ and its menu. `items` empty → `emptyText` in the menu instead. */
export function BarMenu({
  label,
  accent,
  items,
  emptyText,
  size = "md",
  disabled = false,
}: {
  /** aria-label of ☰ and of the menu (e.g. "תפריט"). */
  label: string;
  accent: BarAccent;
  items: BarMenuItem[];
  emptyText?: string;
  size?: BarSize;
  /** ☰ keeps its place but can't open (e.g. while the screen loads). */
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const list = () => [
      ...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []),
    ];
    list()[0]?.focus();
    function onPointerDown(e: PointerEvent) {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
        return;
      }
      const all = list();
      const i = all.indexOf(document.activeElement as HTMLElement);
      if (i === -1 || all.length === 0) return;
      const to =
        e.key === "ArrowDown"
          ? (i + 1) % all.length
          : e.key === "ArrowUp"
            ? (i - 1 + all.length) % all.length
            : e.key === "Home"
              ? 0
              : e.key === "End"
                ? all.length - 1
                : null;
      if (to !== null) {
        e.preventDefault();
        all[to]?.focus();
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

  return (
    // The ref wraps ☰ too, so tapping ☰ toggles instead of close-then-reopen.
    <div ref={menuRef} className="relative">
      {open ? (
        <div
          role="menu"
          aria-label={label}
          className="absolute bottom-full start-0 z-50 mb-xs flex min-w-max flex-col rounded-lg border border-hairline bg-card p-2xs shadow-lifted"
        >
          {items.length === 0 && emptyText ? (
            <p className="px-sm py-xs type-caption text-muted">{emptyText}</p>
          ) : (
            items.map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  // Focus back on ☰ BEFORE the action, so a dialog it opens
                  // returns the focus there when it closes.
                  buttonRef.current?.focus();
                  setOpen(false);
                  item.onSelect();
                }}
                className={`${MENU_ITEM[size]} ${item.danger ? "text-danger" : "text-ink"}`}
              >
                {item.label}
              </button>
            ))
          )}
        </div>
      ) : null}
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`${ICON_BUTTON[size]} ${open ? BAR_ACCENTS[accent].lit : "text-muted"}`}
      >
        <MenuIcon width={18} height={18} />
      </button>
    </div>
  );
}

/**
 * A round icon button in the bar (or in a row next to it). `variant`:
 *   "plain"  — muted; `on` (its row / field is open) lights it in the accent;
 *   "filled" — the accent fill (the main action); `on` adds a ring instead.
 * Every other prop (aria-*, data-*, disabled, onClick, type) goes to <button>.
 */
export function BarIconButton({
  label,
  accent,
  size = "md",
  variant = "plain",
  on = false,
  children,
  ...rest
}: {
  label: string;
  accent: BarAccent;
  size?: BarSize;
  variant?: "plain" | "filled";
  on?: boolean;
  children: ReactNode;
} & Omit<ComponentPropsWithoutRef<"button">, "className" | "aria-label" | "children">) {
  const a = BAR_ACCENTS[accent];
  const look =
    variant === "filled" ? `${a.fill} ${on ? a.ring : ""}` : on ? a.lit : "text-muted";
  return (
    <button type="button" {...rest} aria-label={label} className={`${ICON_BUTTON[size]} ${look}`}>
      {children}
    </button>
  );
}

export interface BarSegment<K extends string> {
  key: K;
  label: string;
  /** What a screen reader hears when the visible label is shortened. */
  ariaLabel?: string;
}

/** The sections as pill segments; the active one is filled with the accent. */
export function BarSegments<K extends string>({
  segments,
  active,
  onChange,
  accent,
}: {
  segments: BarSegment<K>[];
  active: K;
  onChange: (next: K) => void;
  accent: BarAccent;
}) {
  // Five segments only fit a phone with the tighter padding; labels never wrap.
  const pad = segments.length > 4 ? "px-xs" : "px-sm";
  const rowRef = useRef<HTMLDivElement>(null);

  // On a narrow phone the row scrolls inside the capsule (#73): keep the active
  // segment in view. Scrolls ONLY the row (never the page), and only if needed.
  // Also when the row's width changes (search opens beside it, rotation).
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const reveal = () => {
      const btn = row.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!btn || row.scrollWidth <= row.clientWidth) return;
      const r = row.getBoundingClientRect();
      const b = btn.getBoundingClientRect();
      if (b.left < r.left) row.scrollLeft -= r.left - b.left;
      else if (b.right > r.right) row.scrollLeft += b.right - r.right;
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(reveal);
    ro.observe(row);
    return () => ro.disconnect();
  }, [active]);

  return (
    // Its own scroll row, so ☰ (a sibling, outside it) never scrolls away and
    // its menu is never clipped by the row's overflow.
    // `-m-2xs p-2xs`: room inside the scroll box for the focus ring (which
    // sits outside each button), without changing the bar's size.
    <div ref={rowRef} className="no-scrollbar -m-2xs flex min-w-0 gap-2xs overflow-x-auto p-2xs">
      {segments.map((s) => {
        const isActive = active === s.key;
        return (
          <button
            key={s.key}
            type="button"
            aria-pressed={isActive}
            aria-label={s.ariaLabel}
            onClick={() => onChange(s.key)}
            className={`shrink-0 whitespace-nowrap rounded-pill py-2xs type-label interactive motion-safe:active:scale-[0.97] ${pad} ${
              isActive ? BAR_ACCENTS[accent].fill : "text-muted"
            }`}
          >
            {s.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 🔍 collapsed to an icon; tapping expands an input (focused) that filters the
 * current screen. ✕ clears it and collapses back. Starts open when there is
 * already text; collapses when the screen clears the text itself.
 */
export function BarSearch({
  value,
  onChange,
  label,
  placeholder,
  closeLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  /** aria-label of the 🔍 button and the input. */
  label: string;
  placeholder: string;
  closeLabel: string;
}) {
  const [open, setOpen] = useState(value !== "");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // The screen changed and cleared the search — collapse with it.
  useEffect(() => {
    if (value === "" && document.activeElement !== inputRef.current) setOpen(false);
  }, [value]);

  if (!open) {
    return (
      <button type="button" aria-label={label} onClick={() => setOpen(true)} className={`${ICON_BUTTON.md} text-muted`}>
        <SearchIcon width={18} height={18} />
      </button>
    );
  }
  return (
    <label className="flex items-center gap-2xs ps-xs text-muted">
      <SearchIcon width={16} height={16} aria-hidden />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="w-36 bg-transparent py-2xs type-label text-ink outline-none placeholder:text-muted"
      />
      <button
        type="button"
        aria-label={closeLabel}
        onClick={() => {
          onChange("");
          setOpen(false);
        }}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted interactive"
      >
        <CloseIcon width={14} height={14} />
      </button>
    </label>
  );
}
