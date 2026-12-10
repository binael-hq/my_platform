"use client";

/**
 * Floating bar — the shared bar (`@/components/floating-bar`) on the training
 * tool's amber:
 *
 *   ☰  hamburger — opens a small menu above the bar: New plan, My plans, and —
 *                  while a plan is open — Rename and Delete plan (Delete only
 *                  for the plan's owner).
 *   🔍 search    — collapsed to an icon; tapping expands an input that filters
 *                  the CURRENT screen's list (plans / days / exercises). ✕
 *                  clears it and collapses back.
 */
import { useI18n, type MessageKey } from "@/i18n";
import { BarDivider, BarMenu, BarSearch, FloatingBar } from "@/components/floating-bar/FloatingBar";

export interface BarMenuItem {
  labelKey: MessageKey;
  onSelect: () => void;
  danger?: boolean;
}

export function TrainingBar({
  search,
  onSearchChange,
  menu,
}: {
  search: string;
  onSearchChange: (next: string) => void;
  menu: BarMenuItem[];
}) {
  const { t } = useI18n();
  return (
    <FloatingBar label={t("training.barLabel")}>
      <BarMenu
        label={t("training.menu")}
        accent="amber"
        items={menu.map((item) => ({
          key: item.labelKey,
          label: t(item.labelKey),
          onSelect: item.onSelect,
          danger: item.danger,
        }))}
      />
      <BarDivider />
      <BarSearch
        value={search}
        onChange={onSearchChange}
        label={t("training.search")}
        placeholder={t("training.searchPlaceholder")}
        closeLabel={t("training.closeSearch")}
      />
    </FloatingBar>
  );
}
