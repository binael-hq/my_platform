"use client";

/**
 * EXPLORE BRANCH ONLY (`explore/shopping-bar`) — never merged as is.
 *
 * Three ways to keep the floating bar FIXED (it never turns into another row)
 * while filtering "My lists" by type and while adding an item, picked by
 * `?bar=` in the address so all three run from one build:
 *
 *   (none) — today: the bar itself turns into the types row / the add row.
 *   a      — the row opens ABOVE the bar; the bar stays, its button lit.
 *   b      — a BOTTOM SHEET slides up with the types / the add row.
 *   c      — the types are always at the TOP of "My lists" (no 🏷 in the bar);
 *            ＋ opens the add row at the TOP of the list.
 */
import { useEffect, useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";

export type BarVariant = "now" | "a" | "b" | "c";

export function useBarVariant(): BarVariant {
  const v = useSearchParams().get("bar");
  return v === "a" || v === "b" || v === "c" ? v : "now";
}

/** A sheet from the bottom edge over a scrim; a tap outside or Escape closes. */
export function BottomSheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="ds-backdrop fixed inset-0 z-[70] flex items-end bg-scrim" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="ds-panel flex max-h-[80%] min-h-[40%] w-full flex-col gap-sm overflow-y-auto rounded-t-xl bg-card px-lg pb-xl pt-sm shadow-lifted"
      >
        <span aria-hidden="true" className="h-1 w-10 shrink-0 self-center rounded-pill bg-hairline" />
        <h2 id={titleId} className="type-heading text-ink">
          {title}
        </h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}
