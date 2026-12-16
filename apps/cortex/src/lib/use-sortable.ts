"use client";

/**
 * Drag to reorder (ARCHITECTURE.md #76) — a small pointer-based sortable list,
 * for the tool words (a horizontal RTL/LTR row) and the Home windows (a
 * column). No library: the list is short and the rule is simple.
 *
 * Only while `enabled` (edit mode):
 * - Mouse / pen: press and move more than a few px — the item is picked up.
 * - Touch: press and HOLD still for a moment, then move — the item is picked
 *   up. A finger that moves before that is a scroll, left to the browser, so
 *   the page (or the row) still scrolls in edit mode. Once held, a non-passive
 *   touchmove listener stops the browser from scrolling under the drag.
 * The list reorders live as the pointer passes the middle of another item,
 * and the page/row scrolls when the pointer nears its edge. Releasing commits
 * the new order through `onCommit`. A press that never moved is an ordinary
 * tap and goes through; the click that ends a drag is swallowed.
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

/** The nearest ancestor that scrolls along `axis`, else the page. */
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
  onCommit,
}: {
  ids: readonly string[];
  axis: "x" | "y";
  enabled: boolean;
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
        } else {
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
    const r = box ? box.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const target: { scrollBy: (x: number, y: number) => void } = box ?? window;
    if (axis === "y") {
      if (y < r.top + EDGE_PX) target.scrollBy(0, -EDGE_STEP);
      else if (y > r.bottom - EDGE_PX) target.scrollBy(0, EDGE_STEP);
    } else {
      if (x < r.left + EDGE_PX) target.scrollBy(-EDGE_STEP, 0);
      else if (x > r.right - EDGE_PX) target.scrollBy(EDGE_STEP, 0);
    }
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
    // The press is followed on the WINDOW, not on the item: during a live
    // reorder React moves the item's node, which drops pointer capture and
    // would strand an element-bound drag after its first step.
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      // A fresh press: a stale "just dragged" flag must never eat this tap.
      justDragged.current = false;
      if (!enabled || (e.pointerType === "mouse" && e.button !== 0)) return;
      press.current?.detach();
      const touch = e.pointerType === "touch";
      const pointerId = e.pointerId;
      const p: Press = {
        id,
        x: e.clientX,
        y: e.clientY,
        touch,
        armed: !touch,
        moved: false,
        timer: null,
        detach: () => {},
      };
      if (touch) {
        p.timer = setTimeout(() => {
          if (press.current === p) p.armed = true;
        }, TOUCH_HOLD_MS);
      }

      const onMove = (ev: globalThis.PointerEvent) => {
        if (ev.pointerId !== pointerId || press.current !== p || !enabledRef.current) return;
        if (!p.moved) {
          if (Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < PICK_UP_PX) return;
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
        // Swallow the click that may end this drag (mouse), but never a later
        // tap: touch drags usually send no click at all.
        justDragged.current = true;
        setTimeout(() => {
          justDragged.current = false;
        }, 0);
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
    },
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

  return { order, dragging, itemProps };
}
