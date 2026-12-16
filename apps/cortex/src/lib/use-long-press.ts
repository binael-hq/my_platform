"use client";

/**
 * Long-press on any element (#74): touch, pen or mouse held still for `ms`,
 * or the context-menu gesture (right-click; Android fires it on a long touch
 * too). The tap that ends a long-press is swallowed, so a long-press on a link
 * never also follows it. Moving the finger more than a few px cancels (that is
 * a scroll, not a press).
 *
 * Spread `handlers` on the element; wrap its own onClick with `guardClick`.
 */
import { useCallback, useEffect, useRef, type MouseEvent, type PointerEvent } from "react";

const MOVE_TOLERANCE = 10;

export function useLongPress<E extends HTMLElement>(
  onLongPress: (el: E) => void,
  { ms = 500, enabled = true }: { ms?: number; enabled?: boolean } = {},
) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  // The latest callback, read when the timer fires (never a stale closure).
  const callback = useRef(onLongPress);
  useEffect(() => {
    callback.current = onLongPress;
  });

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  }, []);

  useEffect(() => clear, [clear]);

  const fire = useCallback((el: E) => {
    clear();
    fired.current = true;
    callback.current(el);
  }, [clear]);

  const handlers = {
    onPointerDown: (e: PointerEvent<E>) => {
      fired.current = false;
      if (!enabled || (e.pointerType === "mouse" && e.button !== 0)) return;
      clear();
      start.current = { x: e.clientX, y: e.clientY };
      const el = e.currentTarget;
      timer.current = setTimeout(() => fire(el), ms);
    },
    onPointerMove: (e: PointerEvent<E>) => {
      const s = start.current;
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > MOVE_TOLERANCE) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (e: MouseEvent<E>) => {
      if (!enabled) return;
      e.preventDefault();
      if (!fired.current) fire(e.currentTarget);
    },
  };

  /** Call first in the element's onClick: true (and the click is cancelled)
   * when this click only ends a long-press. */
  const guardClick = (e: MouseEvent<E>): boolean => {
    // A keyboard activation (detail 0) never ends a press: let it through,
    // even if a long touch left the flag set without a click after it.
    if (e.detail === 0) {
      fired.current = false;
      return false;
    }
    if (!fired.current) return false;
    fired.current = false;
    e.preventDefault();
    return true;
  };

  return { handlers, guardClick };
}
