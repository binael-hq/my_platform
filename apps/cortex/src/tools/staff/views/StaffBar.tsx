"use client";

/**
 * The staff tool's floating bar — the shared bar (`@/components/floating-bar`)
 * on the staff tool's teal: ☰, a divider, then the daily sections (Employees /
 * Add). ☰ holds "Roles" (?view=roles), the occasional screen — like "Manage
 * suppliers" behind the orders ☰.
 */
import { useI18n } from "@/i18n";
import { BarDivider, BarMenu, BarSegments, FloatingBar } from "@/components/floating-bar/FloatingBar";
import type { StaffSection } from "../nav";

export function StaffBar({
  section,
  onChange,
}: {
  section: StaffSection;
  onChange: (next: StaffSection) => void;
}) {
  const { t } = useI18n();
  return (
    <FloatingBar label={t("staff.sectionsLabel")}>
      <BarMenu
        label={t("staff.menu")}
        accent="teal"
        items={[{ key: "roles", label: t("staff.tabRoles"), onSelect: () => onChange("roles") }]}
      />
      <BarDivider />
      <BarSegments
        accent="teal"
        active={section}
        onChange={onChange}
        segments={[
          { key: "members", label: t("staff.tabMembers") },
          { key: "add", label: t("staff.tabAdd") },
        ]}
      />
    </FloatingBar>
  );
}
