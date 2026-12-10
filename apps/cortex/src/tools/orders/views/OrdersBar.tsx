"use client";

/**
 * Floating bar — the shared bar (`@/components/floating-bar`) on the orders
 * tool's green. Stage 2 holds two controls:
 *
 *   ☰  hamburger — opens a small menu above the bar. Today: "Manage suppliers".
 *                  Future items (things done occasionally, not daily) go here.
 *   🔍 search    — collapsed to an icon; tapping expands an input that filters
 *                  the CURRENT level only. ✕ clears it and collapses back.
 *
 * DOCKED: not sticky itself — FullScreen's bottom dock (sticky bottom-sm +
 * mt-auto) holds it, so the "To order (X)" button can sit right above it.
 */
import { useI18n } from "@/i18n";
import { BarDivider, BarMenu, BarSearch, FloatingBar } from "@/components/floating-bar/FloatingBar";

export function OrdersBar({
  search,
  onSearchChange,
  onManageSuppliers,
}: {
  search: string;
  onSearchChange: (next: string) => void;
  onManageSuppliers: () => void;
}) {
  const { t } = useI18n();
  return (
    <FloatingBar docked>
      <BarMenu
        label={t("orders.menu")}
        accent="green"
        items={[{ key: "suppliers", label: t("orders.manageSuppliers"), onSelect: onManageSuppliers }]}
      />
      <BarDivider />
      <BarSearch
        value={search}
        onChange={onSearchChange}
        label={t("orders.search")}
        placeholder={t("orders.searchPlaceholder")}
        closeLabel={t("orders.closeSearch")}
      />
    </FloatingBar>
  );
}
