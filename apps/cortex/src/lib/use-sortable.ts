"use client";

/**
 * Drag to reorder (ARCHITECTURE.md #76) — a small pointer-based sortable list,
 * for the tool words (a horizontal RTL/LTR row) and the Home windows (a
 * column). No library: the list is short and the rule is simple.
 *
 * Press an item and move more than a few px: it is picked up (marked by
 * `dragging`) and the list reorders live as the pointer passes the middle of
 * another item. Releasing commits the new order through `onCommit`. A press
 * that never moved is an ordinary tap and goes through. Only while `enabled`
 * (edit mode); items then get `touch-action: none`, so a drag never scrolls.
 */
import { useCallback, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { moveItem } from "./shell-layout-core";

const PICK_UP_PX = 6;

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
  const start = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const justDragged = useRef(false);
  // The live order also in a ref: handlers read and commit it directly, so no
  // side effect ever runs inside a state updater.
  const liveRef = useRef<string[] | null>(null);
  const setOrder = (next: string[] | null) => {
    liveRef.current = next;
    setLive(next);
  };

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

  const itemProps = (id: string) => ({
    ref: (el: HTMLElement | null) => {
      if (el) els.current.set(id, el);
      else els.current.delete(id);
    },
    "data-dragging": dragging === id || undefined,
    style: enabled ? ({ touchAction: "none" } satisfies CSSProperties) : undefined,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (!enabled || (e.pointerType === "mouse" && e.button !== 0)) return;
      start.current = { id, x: e.clientX, y: e.clientY, moved: false };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const s = start.current;
      if (!enabled || !s || s.id !== id) return;
      if (!s.moved) {
        if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < PICK_UP_PX) return;
        s.moved = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setDragging(id);
        setOrder([...ids]);
      }
      const current = liveRef.current ?? [...ids];
      const from = current.indexOf(id);
      const to = indexAt(e.clientX, e.clientY, current.filter((x) => x !== id));
      if (to !== from) setOrder(moveItem(current, from, to));
    },
    onPointerUp: () => {
      const s = start.current;
      start.current = null;
      if (!s?.moved) return;
      justDragged.current = true;
      const final = liveRef.current;
      setDragging(null);
      setOrder(null);
      if (final) onCommit(final);
    },
    onPointerCancel: () => {
      start.current = null;
      setDragging(null);
      setOrder(null);
    },
    /** Swallow the click that ends a drag. */
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (justDragged.current) {
        justDragged.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
  });

  return { order, dragging, itemProps };
}
