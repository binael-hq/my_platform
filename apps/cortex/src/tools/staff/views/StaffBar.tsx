"use client";

/**
 * The staff tool's floating bar — the SAME markup and behaviour as the shifts
 * bar (`tools/shifts/views/ShiftsBar.tsx`, `SectionBar`), on the staff tool's
 * teal: the ☰ hamburger at the edge, a hairline divider, then the daily sections
 * as segments (Employees / Add).
 *
 * ☰ opens a small menu above the bar — the orders/shifts pattern for things
 * done occasionally, not daily. Today: "Roles" (?view=roles), like "Manage
 * suppliers" behind the orders ☰. Tap anywhere else or Escape closes it.
 *
 * NOTE: each tool still keeps its own copy of this bar (orders, shifts, training,
 * shopping, tasks, staff). A shared component is proposed separately.
 */
import { useEffect, useRef, useState } from "react";
import { useI18n, type MessageKey } from "@/i18n";
import { MenuIcon } from "@/components/icons";
import type { StaffSection } from "../nav";

const SECTIONS: { key: StaffSection; labelKey: MessageKey }[] = [
  { key: "members", labelKey: "staff.tabMembers" },
  { key: "add", labelKey: "staff.tabAdd" },
];

const MENU: { key: StaffSection; labelKey: MessageKey }[] = [{ key: "roles", labelKey: "staff.tabRoles" }];

export function StaffBar({
  section,
  onChange,
}: {
  section: StaffSection;
  onChange: (next: StaffSection) => void;
}) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Tap anywhere else (or Escape) closes the menu. A listener, not a full-screen
  // `fixed` scrim: the bar's backdrop-blur makes it the containing block for
  // fixed children, so such a scrim would cover only the bar itself.
  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(e: PointerEvent) {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  return (
    <nav
      aria-label={t("staff.sectionsLabel")}
      className="sticky bottom-sm z-40 mt-auto flex w-fit shrink-0 items-center gap-2xs self-center rounded-pill border border-hairline bg-card/70 p-2xs shadow-lifted backdrop-blur-md"
    >
      <div ref={menuRef} className="relative">
        {menuOpen ? (
          <div
            role="menu"
            className="absolute bottom-full start-0 z-50 mb-xs flex min-w-max flex-col rounded-lg border border-hairline bg-card p-2xs shadow-lifted"
          >
            {MENU.map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onChange(item.key);
                }}
                className="rounded-md px-sm py-xs text-start type-label text-ink interactive"
              >
                {t(item.labelKey)}
              </button>
            ))}
          </div>
        ) : null}
        <button
          type="button"
          aria-label={t("staff.menu")}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full interactive motion-safe:active:scale-[0.97] ${
            menuOpen ? "bg-app-teal/15 text-app-teal" : "text-muted"
          }`}
        >
          <MenuIcon width={18} height={18} />
        </button>
      </div>
      <span className="h-5 w-px shrink-0 bg-hairline" aria-hidden="true" />
      {SECTIONS.map((s) => {
        const isActive = section === s.key;
        return (
          <button
            key={s.key}
            type="button"
            aria-pressed={isActive}
            onClick={() => onChange(s.key)}
            className={`whitespace-nowrap rounded-pill px-sm py-2xs type-label interactive motion-safe:active:scale-[0.97] ${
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
