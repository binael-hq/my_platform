"use client";

/**
 * The staff tool's floating section bar — the same chrome as the shifts and
 * orders bars (`sticky bottom-sm` + `mt-auto`, translucent card, backdrop blur),
 * on the staff tool's teal: Members / Add / Roles as segments.
 */
import { useI18n, type MessageKey } from "@/i18n";
import type { StaffSection } from "../nav";

const SECTIONS: { key: StaffSection; labelKey: MessageKey }[] = [
  { key: "members", labelKey: "staff.tabMembers" },
  { key: "add", labelKey: "staff.tabAdd" },
  { key: "roles", labelKey: "staff.tabRoles" },
];

export function StaffBar({
  section,
  onChange,
}: {
  section: StaffSection;
  onChange: (next: StaffSection) => void;
}) {
  const { t } = useI18n();
  return (
    <nav
      aria-label={t("staff.sectionsLabel")}
      className="sticky bottom-sm z-40 mt-auto flex w-fit shrink-0 items-center gap-2xs self-center rounded-pill border border-hairline bg-card/70 p-2xs shadow-lifted backdrop-blur-md"
    >
      {SECTIONS.map((s) => {
        const isActive = section === s.key;
        return (
          <button
            key={s.key}
            type="button"
            aria-pressed={isActive}
            onClick={() => onChange(s.key)}
            className={`whitespace-nowrap rounded-pill px-md py-2xs type-label interactive motion-safe:active:scale-[0.97] ${
              isActive ? "bg-app-teal text-on-fill" : "text-muted"
            }`}
          >
            {t(s.labelKey)}
          </button>
        );
      })}
    </nav>
  );
}
