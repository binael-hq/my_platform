"use client";

/**
 * The staff tool's floating bar — the shared bar (`@/components/floating-bar`)
 * on the staff tool's teal: ☰, a divider, then the daily sections (Employees /
 * Add). ☰ holds "Join by link" (?view=join, #68) and "Roles" (?view=roles), the occasional screens — like "Manage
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
        items={[
          { key: "join", label: t("staff.tabJoin"), onSelect: () => onChange("join") },
          { key: "roles", label: t("staff.tabRoles"), onSelect: () => onChange("roles") },
        ]}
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
