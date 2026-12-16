"use client";

/**
 * The app "tabs" row — a YouTube-style horizontal chip strip rendered by the
 * shell directly under the Header, so it appears on EVERY screen. It shows only
 * the INSTALLED apps (passed in, already resolved from the registry): "הכל" →
 * Home, one chip per installed app → its page, and a trailing "+" → the store.
 * The selected (dark) chip is derived from the current route. Long-pressing (or
 * right-clicking / pressing Delete on) an installed chip makes every tool word
 * wiggle and opens a small floating panel under it, "<tool> appears in:", with
 * a word per space of the user to turn it on or off there (#75) — removing it
 * from the current space is unchecking that space. No backdrop: a tap outside
 * the panel or Escape closes it. The row scrolls horizontally (RTL) with the
 * scrollbar hidden.
 *
 * EDIT MODE (#76): that long-press also turns edit mode on. While it is on the
 * words wiggle, a tap on a word opens its panel instead of navigating, and a
 * word can be dragged to a new place; the order is saved per user per space
 * (lib/shell-layout.ts). "Done" in the small edit bar ends it.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PlusIcon } from "@/components/icons";
import { useI18n } from "@/i18n";
import { setEditMode, useEditMode, useShellLayout } from "@/lib/shell-layout";
import { useSortable } from "@/lib/use-sortable";
import { ToolSpacesPanel } from "./ToolSpacesPanel";

export interface ToolTab {
  id: string;
  label: string;
  route: string;
  /** A system tool (not installed, e.g. platform admin): no remove / pin menu. */
  system?: boolean;
}

// `touch-manipulation` drops the ~300ms mobile tap delay; `py-2xs` lets the
// chip's height hug its text (YouTube-style) rather than lock a tall tap target.
const CHIP_BASE =
  "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md px-lg py-2xs touch-manipulation interactive motion-safe:active:scale-[0.97]";

const LONG_PRESS_MS = 500;
/** Gap between a chip and its panel, and a rough panel height for the
 * below/above flip decision. */
const MENU_GAP = 6;
const MENU_EST_HEIGHT = 170;

/** Where the open menu is anchored — the target chip's viewport geometry. */
interface MenuAnchor {
  id: string;
  label: string;
  route: string;
  centerX: number;
  top: number;
  bottom: number;
}

export function AppTabsRow({ tools }: { tools: ToolTab[] }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const editing = useEditMode();
  const [, updateLayout] = useShellLayout();

  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set when a long-press fired so the ensuing click doesn't also navigate.
  const suppressClick = useRef(false);
  // Points at the currently-active tool chip so we can scroll it into view when the
  // route changes — the highlighted chip can otherwise sit off-screen in the row.
  const activeRef = useRef<HTMLAnchorElement>(null);

  const isActive = (route: string) => (route === "/" ? pathname === "/" : pathname === route);

  // Anchor the menu to the chip element itself (centered on it), so it's obvious
  // which chip is being removed regardless of where the pointer/cursor was.
  const openMenu = (tab: ToolTab, chip: HTMLElement) => {
    if (tab.system) return;
    const r = chip.getBoundingClientRect();
    suppressClick.current = true;
    setEditMode(true);
    setMenu({ id: tab.id, label: tab.label, route: tab.route, centerX: r.left + r.width / 2, top: r.top, bottom: r.bottom });
  };

  const clearTimer = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };

  // Close the panel on Escape, and on a press anywhere outside it (a document
  // listener, not a full-screen catcher: nothing covers the page).
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    const onDown = (e: PointerEvent) => {
      if (!panelRef.current?.contains(e.target as Node)) setMenu(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [menu]);

  // A route change (e.g. removing the tool from the space you are on sends you
  // home) closes the panel.
  const [menuPath, setMenuPath] = useState(pathname);
  if (pathname !== menuPath) {
    setMenuPath(pathname);
    setMenu(null);
  }
  // Its word left the row (removed from the active space): close the panel.
  if (menu && !tools.some((tool) => tool.id === menu.id)) setMenu(null);

  // Cancel a pending long-press timer if the row unmounts mid-press (e.g. a chip
  // held while the shell navigates to a full-bleed route) so it can't fire
  // `setMenu` after unmount.
  useEffect(() => () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
  }, []);

  // On every route change, scroll the active tool chip into view. `inline: "center"`
  // centers it when possible (edge chips naturally stay near the edge); `block:
  // "nearest"` avoids any vertical page scroll; `behavior: "auto"` is instant since
  // this coincides with the screen transition.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ inline: "center", block: "nearest", behavior: "auto" });
  }, [pathname]);

  // Drag to reorder (edit mode only). The system tab (platform admin) is not
  // part of the user's order; it stays last.
  // Does the row scroll sideways? Then a finger on a word must still be able
  // to scroll it, so words drag after a short hold; when it all fits, a word
  // drags at once (#76).
  const rowRef = useRef<HTMLDivElement>(null);
  const [rowOverflows, setRowOverflows] = useState(false);
  const toolCount = tools.length;
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setRowOverflows(row.scrollWidth > row.clientWidth + 1));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [toolCount]);
  const sortable = useSortable({
    ids: tools.filter((tab) => !tab.system).map((tab) => tab.id),
    axis: "x",
    enabled: editing,
    touchNow: !rowOverflows,
    onCommit: (next) => updateLayout((prev) => ({ ...prev, tabs: next })),
  });
  // Picking a word up closes its panel.
  if (sortable.dragging && menu) setMenu(null);
  const byId = new Map(tools.map((tab) => [tab.id, tab]));
  const ordered = [
    ...sortable.order.flatMap((id) => (byId.get(id) ? [byId.get(id)!] : [])),
    ...tools.filter((tab) => tab.system),
  ];

  // Flip above the chip if there isn't room below it in the viewport.
  const placeAbove =
    menu !== null &&
    typeof window !== "undefined" &&
    menu.bottom + MENU_GAP + MENU_EST_HEIGHT > window.innerHeight;

  return (
    // The OUTER container carries the standard hairline rule that separates the
    // shell chrome from every tool's content, on every screen. It sits here (not
    // on the scrolling strip inside) so it spans the full row width and never
    // scrolls with the chips. Tools must NOT add their own rule.
    <div className="border-b border-hairline">
      <div
        ref={rowRef}
        role="tablist"
        aria-label={t("home.appTabsLabel")}
        className="no-scrollbar flex gap-xs overflow-x-auto pb-xs"
      >
      {/* "הכל" — Home / the glance view. Not removable. */}
      <Link
        href="/"
        prefetch={true}
        role="tab"
        aria-selected={isActive("/")}
        className={`${CHIP_BASE} ${isActive("/") ? "bg-accent text-on-fill type-heading" : "bg-hairline text-ink type-heading"}`}
      >
        {t("home.allTab")}
      </Link>

      {/* Installed apps — long-press / right-click / Delete to uninstall. */}
      {ordered.map((tab) => {
        const active = isActive(tab.route);
        const menuOpen = menu?.id === tab.id;
        const sort = tab.system ? null : sortable.itemProps(tab.id);
        const dragged = sortable.dragging === tab.id;
        return (
          <Link
            key={tab.id}
            ref={(el) => {
              if (active) activeRef.current = el;
              sort?.ref(el);
            }}
            style={sort?.style}
            onClickCapture={sort?.onClickCapture}
            onDragStart={sort?.onDragStart}
            href={tab.route}
            prefetch={true}
            role="tab"
            aria-selected={active}
            className={`${CHIP_BASE} ${active ? "bg-accent text-on-fill type-heading" : "bg-hairline text-ink type-heading"} ${
              menuOpen || dragged ? "ring-2 ring-accent" : ""
            } ${(menu || editing) && !tab.system && !dragged ? "ds-wiggle" : ""} ${
              dragged ? "scale-110 shadow-lifted" : ""
            } select-none [-webkit-touch-callout:none]`}
            onClick={(e) => {
              if (suppressClick.current) {
                e.preventDefault();
                suppressClick.current = false;
                return;
              }
              // In edit mode a tap opens the word's panel; it never navigates.
              if (editing && !tab.system) {
                e.preventDefault();
                openMenu(tab, e.currentTarget);
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              // In edit mode a hold is the start of a drag (Android sends a
              // context menu for it); a tap opens the panel instead.
              if (editing && !tab.system) return;
              openMenu(tab, e.currentTarget);
            }}
            onKeyDown={(e) => {
              if (e.key === "Delete" || e.key === "Backspace" || e.key === "ContextMenu") {
                e.preventDefault();
                openMenu(tab, e.currentTarget);
              }
            }}
            onPointerDown={(e) => {
              // A fresh press must never be gated by a stale suppress flag left
              // by an earlier long-press whose popover was dismissed without
              // tapping the chip — otherwise this tap gets swallowed.
              suppressClick.current = false;
              sort?.onPointerDown(e);
              if (e.pointerType !== "touch" || editing) return;
              clearTimer();
              const chip = e.currentTarget;
              pressTimer.current = setTimeout(() => openMenu(tab, chip), LONG_PRESS_MS);
            }}
            onPointerUp={clearTimer}
            onPointerCancel={clearTimer}
            onPointerLeave={clearTimer}
            onPointerMove={clearTimer}
          >
            {tab.label}
          </Link>
        );
      })}

      {/* Trailing "+" pill → the store (#77), opened like a tool: the row
          stays and "+" is marked while it is open. "כל הכלים" (the catalog)
          stays in the bottom bar. */}
      <Link
        href="/store"
        prefetch={true}
        role="tab"
        aria-selected={isActive("/store")}
        aria-label={t("store.title")}
        className={`${CHIP_BASE} ${
          isActive("/store") ? "bg-accent text-on-fill type-heading" : "bg-hairline text-ink type-heading"
        }`}
      >
        <PlusIcon width={18} height={18} />
      </Link>

      {menu ? (
        // The panel, anchored to (and centered on) the target chip. Fixed
        // position so the row's horizontal overflow never clips it and the row
        // layout never shifts. The centering `translateX(-50%)` lives on this
        // OUTER wrapper, which is NOT animated, while the `ds-panel` entrance
        // (which animates `transform`) lives on the inner panel — split, they
        // compose: centered from the first frame. Kept inside the screen.
        <div
          ref={panelRef}
          className="fixed z-50"
          style={{
            left: Math.min(Math.max(menu.centerX, 136), (typeof window === "undefined" ? 0 : window.innerWidth) - 136),
            top: placeAbove ? menu.top - MENU_GAP : menu.bottom + MENU_GAP,
            transform: placeAbove ? "translate(-50%, -100%)" : "translateX(-50%)",
          }}
        >
          <ToolSpacesPanel
            appKey={menu.id}
            label={menu.label}
            route={menu.route}
            onDone={() => setMenu(null)}
          />
        </div>
      ) : null}
      </div>
    </div>
  );
}
