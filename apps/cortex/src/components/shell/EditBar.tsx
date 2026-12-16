"use client";

/**
 * The small floating bar of edit mode (ARCHITECTURE.md #76): "drag to
 * arrange · Done". Shown only while edit mode is on, as the same floating
 * capsule the tools use, a little above the tab bar. "Done" or Escape ends
 * edit mode; leaving the screen ends it too (AppShell).
 */
import { useEffect } from "react";
import { BAR_CAPSULE } from "@/components/floating-bar/FloatingBar";
import { useI18n } from "@/i18n";
import { setEditMode, useEditMode } from "@/lib/shell-layout";

export function EditBar() {
  const { t } = useI18n();
  const editing = useEditMode();

  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditMode(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [editing]);

  if (!editing) return null;
  return (
    <div
      role="toolbar"
      aria-label={t("edit.barLabel")}
      className={`absolute bottom-sm left-1/2 z-50 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 ps-md ${BAR_CAPSULE}`}
    >
      <span className="type-label text-muted">{t("edit.hint")}</span>
      <span className="type-label text-muted" aria-hidden="true">
        ·
      </span>
      <button
        type="button"
        onClick={() => setEditMode(false)}
        className="min-h-8 rounded-pill bg-accent px-md type-label text-on-fill touch-manipulation interactive motion-safe:active:scale-[0.97]"
      >
        {t("edit.done")}
      </button>
    </div>
  );
}
