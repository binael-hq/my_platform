"use client";

/**
 * Drag to reorder (ARCHITECTURE.md #76) — a small pointer-based sortable list,
 * for the tool words (a horizontal RTL/LTR row) and the Home windows (a
 * column). No library: the list is short and the rule is simple.
 *
 * Only while `enabled` (edit mode):
 * - Mouse / pen: press and move more than a few px — the item is picked up.
 * - Touch, `touchNow` (the tool words, which wrap in edit mode): the same,
 *   at once — the items get `touch-action: none`, so a finger on an item
 *   drags it. A row ("x") may wrap onto several lines.
 * - Touch, otherwise (the Home windows, which fill the screen and must still
 *   let it scroll): a finger on the item's HANDLE (`handleProps`, the ⠿ grip)
 *   drags at once; a finger elsewhere on it is a scroll, unless it is HELD
 *   still for a moment first (then a non-passive touchmove listener stops the
 *   browser from scrolling under the drag).
 * The list reorders live as the pointer passes the middle of another item,
 * and its scrolling container (never the page itself) scrolls when the
 * pointer nears its edge. Releasing commits the new order through
 * `onCommit`. A press that never moved is an ordinary tap and goes through;
 * the click that ends a drag is swallowed.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { moveItem } from "./shell-layout-core";

const PICK_UP_PX = 6;
/** A finger drifts during a tap: a touch picks up only past this. */
const PICK_UP_TOUCH_PX = 12;
const TOUCH_HOLD_MS = 220;
const EDGE_PX = 56;
const EDGE_STEP = 14;

type Press = {
  id: string;
  x: number;
  y: number;
  touch: boolean;
  armed: boolean; // touch: held long enough to drag
  moved: boolean; // picked up
  timer: ReturnType<typeof setTimeout> | null;
  detach: () => void; // removes the window listeners of this press
};

/** The nearest ancestor that scrolls along `axis`, or null. Never the page:
 * scrolling the document would carry the whole shell (the tool row too). */
function scrollerOf(el: HTMLElement, axis: "x" | "y"): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const cs = getComputedStyle(p);
    const overflow = axis === "x" ? cs.overflowX : cs.overflowY;
    const scrolls = axis === "x" ? p.scrollWidth > p.clientWidth : p.scrollHeight > p.clientHeight;
    if (scrolls && (overflow === "auto" || overflow === "scroll")) return p;
  }
  return null;
}

export function useSortable({
  ids,
  axis,
  enabled,
  touchNow = false,
  onCommit,
}: {
  ids: readonly string[];
  axis: "x" | "y";
  enabled: boolean;
  /** A finger on an item drags it at once (no hold). */
  touchNow?: boolean;
  onCommit: (next: string[]) => void;
}) {
  const [live, setLive] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const els = useRef(new Map<string, HTMLElement>());
  const unlisten = useRef(new Map<string, () => void>());
  const press = useRef<Press | null>(null);
  const justDragged = useRef(false);
  // The live order also in a ref: handlers read and commit it directly, so no
  // side effect ever runs inside a state updater.
  const liveRef = useRef<string[] | null>(null);
  const enabledRef = useRef(enabled);
  const setOrder = (next: string[] | null) => {
    liveRef.current = next;
    setLive(next);
  };

  const reset = useCallback(() => {
    const p = press.current;
    if (p?.timer) clearTimeout(p.timer);
    p?.detach();
    press.current = null;
    liveRef.current = null;
    setLive(null);
    setDragging(null);
  }, []);

  // Leaving edit mode mid-drag drops the drag without committing it: the
  // shown state resets here (during render, React's pattern for "state from a
  // prop change"); the release then sees `enabledRef` false and commits nothing.
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (wasEnabled !== enabled) {
    setWasEnabled(enabled);
    if (!enabled) {
      setLive(null);
      setDragging(null);
    }
  }
  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  // Clean up the native listeners on unmount.
  useEffect(() => {
    const map = unlisten.current;
    const pressRef = press;
    return () => {
      for (const off of map.values()) off();
      map.clear();
      pressRef.current?.detach();
    };
  }, []);

  const order = live ?? [...ids];

  /** Where the pointer would drop the dragged item, by the other items'
   * middles (in DOM order, which respects RTL for a row). */
  const indexAt = useCallback(
    (x: number, y: number, current: string[]): number => {
      let index = 0;
      for (const id of current) {
        const el = els.current.get(id);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (axis === "y") {
          if (y > r.top + r.height / 2) index += 1;
        } else if (y > r.bottom) {
          // A row that wraps: every item on an earlier line comes before.
          index += 1;
        } else if (y >= r.top) {
          // Same line: by the middle, in reading direction.
          const rtl = getComputedStyle(el).direction === "rtl";
          const mid = r.left + r.width / 2;
          if (rtl ? x < mid : x > mid) index += 1;
        }
      }
      return index;
    },
    [axis],
  );

  /** Near the edge of the screen (or of the scrolling row): scroll a step. */
  const edgeScroll = (el: HTMLElement, x: number, y: number) => {
    const box = scrollerOf(el, axis);
    if (!box) return;
    const r = box.getBoundingClientRect();
    if (axis === "y") {
      if (y < r.top + EDGE_PX) box.scrollBy(0, -EDGE_STEP);
      else if (y > r.bottom - EDGE_PX) box.scrollBy(0, EDGE_STEP);
    } else {
      if (x < r.left + EDGE_PX) box.scrollBy(-EDGE_STEP, 0);
      else if (x > r.right - EDGE_PX) box.scrollBy(EDGE_STEP, 0);
    }
  };

  /** Start following a press on item `id`. The press is followed on the
   * WINDOW, not on the item: during a live reorder React moves the item's
   * node, which drops pointer capture and would strand an element-bound drag
   * after its first step. */
  const begin = (id: string, e: PointerEvent<HTMLElement>, fromHandle: boolean) => {
    // A fresh press: a stale "just dragged" flag must never eat this tap.
    justDragged.current = false;
    if (!enabled || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (press.current?.timer) clearTimeout(press.current.timer);
    press.current?.detach();
    const touch = e.pointerType === "touch";
    const armedNow = !touch || touchNow || fromHandle;
    const pointerId = e.pointerId;
    const p: Press = {
      id,
      x: e.clientX,
      y: e.clientY,
      touch,
      armed: armedNow,
      moved: false,
      timer: null,
      detach: () => {},
    };
    if (!armedNow) {
      p.timer = setTimeout(() => {
        if (press.current === p) p.armed = true;
      }, TOUCH_HOLD_MS);
    }

    const onMove = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId || press.current !== p || !enabledRef.current) return;
      if (!p.moved) {
        if (Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < (p.touch ? PICK_UP_TOUCH_PX : PICK_UP_PX)) return;
        if (!p.armed) {
          // Touch moved before the hold: it is a scroll, not a drag.
          reset();
          return;
        }
        p.moved = true;
        setDragging(id);
        setOrder([...ids]);
      }
      const el = els.current.get(id);
      if (el) edgeScroll(el, ev.clientX, ev.clientY);
      const current = liveRef.current ?? [...ids];
      const from = current.indexOf(id);
      const to = indexAt(ev.clientX, ev.clientY, current.filter((x) => x !== id));
      if (to !== from) setOrder(moveItem(current, from, to));
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId || press.current !== p) return;
      const final = liveRef.current;
      const moved = p.moved;
      reset();
      if (!moved || !enabledRef.current) return;
      // Swallow the click that may end this drag. Never a later tap: the next
      // press on an item clears the flag (begin), and for a mouse — whose
      // click comes right after the release — a timer clears it too.
      justDragged.current = true;
      if (!p.touch) {
        setTimeout(() => {
          justDragged.current = false;
        }, 0);
      }
      if (final) onCommit(final);
    };
    const onCancel = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId === pointerId && press.current === p) reset();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    p.detach = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    press.current = p;
  };

  const itemProps = (id: string) => ({
    ref: (el: HTMLElement | null) => {
      unlisten.current.get(id)?.();
      unlisten.current.delete(id);
      if (!el) {
        els.current.delete(id);
        return;
      }
      els.current.set(id, el);
      // Once a touch is held (armed), the browser must not scroll under it.
      const onTouchMove = (e: TouchEvent) => {
        const p = press.current;
        if (p && p.id === id && p.armed && e.cancelable) e.preventDefault();
      };
      el.addEventListener("touchmove", onTouchMove, { passive: false });
      unlisten.current.set(id, () => el.removeEventListener("touchmove", onTouchMove));
    },
    "data-dragging": dragging === id || undefined,
    style: enabled && touchNow ? ({ touchAction: "none" } as const) : undefined,
    onPointerDown: (e: PointerEvent<HTMLElement>) => begin(id, e, false),
    /** Swallow the click that ends a drag. */
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (justDragged.current) {
        justDragged.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
    /** No native link/image drag while arranging (it would cancel ours). */
    onDragStart: (e: DragEvent<HTMLElement>) => {
      if (enabled) e.preventDefault();
    },
    /** No long-press link menu while arranging (Android): it kills the drag. */
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      if (enabled) e.preventDefault();
    },
  });

  /** The drag handle inside an item (the ⠿ grip): a finger on it drags at
   * once, even where the item itself needs a hold. */
  const handleProps = (id: string) => ({
    style: enabled ? ({ touchAction: "none" } as const) : undefined,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      e.stopPropagation();
      begin(id, e, true);
    },
  });

  return { order, dragging, itemProps, handleProps };
}
