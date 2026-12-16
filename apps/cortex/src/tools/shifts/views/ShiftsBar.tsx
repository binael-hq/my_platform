"use client";

/**
 * Floating section switchers — the tasks filter bar's chrome (`sticky bottom-sm`
 * + `mt-auto`, translucent card, backdrop blur; see tasks' FilterBar header for
 * why sticky, not fixed): the hamburger at the edge, a hairline divider, then
 * the sections as segments. ONE bar (`SectionBar`), two configurations:
 *
 *   ShiftsBar    (manager)  Shifts (= the schedule by weeks) / Employees /
 *                           Availability, plus "Mine" for a manager who is also
 *                           in the tool. Menu: "Regular shifts" (the weekly
 *                           definitions, ?view=regular), "Positions",
 *                           "Submission questions" (?view=questions)
 *                           and "Manage org members" → the staff tool
 *                           (employees are added to shifts only FROM the org's
 *                           members; a plain link, staff itself is not touched).
 *   EmployeeBar  (employee) My schedule (the default, stage 3) / My
 *                           submission / Shifts (read-only). Future sections
 *                           (my schedule, hours, pay, history) are one entry
 *                           each in EMPLOYEE_SECTIONS + a case in FullScreen.
 *                           Menu: empty for now (staff is admin-only).
 *
 * The hamburger opens a small menu above the bar — things done occasionally, not
 * daily. Built from the shared bar (`@/components/floating-bar`) on coral.
 */
import { useRouter } from "next/navigation";
import { useI18n, type MessageKey } from "@/i18n";
import { BarDivider, BarMenu, BarSegments, FloatingBar } from "@/components/floating-bar/FloatingBar";
import type { EmployeeSection, ShiftsSection } from "../nav";

/** The staff tool's route (matches `TOOL_VIEWS.staff.route`). */
const STAFF_ROUTE = "/tools/staff";

interface BarSection<K extends string> {
  key: K;
  labelKey: MessageKey;
  /** What a screen reader hears when the visible label is shortened. */
  ariaKey?: MessageKey;
}

interface MenuItem {
  labelKey: MessageKey;
  onSelect: () => void;
}

const MANAGER_SECTIONS: BarSection<ShiftsSection>[] = [
  { key: "shifts", labelKey: "shifts.tabShifts" },
  { key: "employees", labelKey: "shifts.tabEmployees" },
  { key: "availability", labelKey: "shifts.tabAvailability" },
  // Short on screen ("Mine") so five segments fit a 360px phone; the full name
  // is what a screen reader hears.
  { key: "mine", labelKey: "shifts.tabMine", ariaKey: "shifts.mySubmission" },
];

/** The employee's sections, in bar order. Add future ones here. */
const EMPLOYEE_SECTIONS: BarSection<EmployeeSection>[] = [
  { key: "schedule", labelKey: "shifts.mySchedule" },
  { key: "mine", labelKey: "shifts.mySubmission" },
  { key: "week", labelKey: "shifts.tabShifts" },
];

export function ShiftsBar({
  section,
  onChange,
  showMine,
  docked = false,
}: {
  section: ShiftsSection;
  onChange: (next: ShiftsSection) => void;
  /** The manager is also an employee in the tool → offer their own week. */
  showMine: boolean;
  /** Inside FullScreen's bottom dock (which is the sticky element). */
  docked?: boolean;
}) {
  const router = useRouter();
  return (
    <SectionBar
      docked={docked}
      sections={MANAGER_SECTIONS.filter((s) => s.key !== "mine" || showMine)}
      active={section}
      onChange={onChange}
      menu={[
        { labelKey: "shifts.regularShifts", onSelect: () => onChange("regular") },
        { labelKey: "shifts.tabPositions", onSelect: () => onChange("positions") },
        { labelKey: "shifts.menuQuestions", onSelect: () => onChange("questions") },
        { labelKey: "shifts.manageMembers", onSelect: () => router.push(STAFF_ROUTE) },
      ]}
    />
  );
}

export function EmployeeBar({
  section,
  onChange,
}: {
  section: EmployeeSection;
  onChange: (next: EmployeeSection) => void;
}) {
  return <SectionBar sections={EMPLOYEE_SECTIONS} active={section} onChange={onChange} menu={[]} />;
}

function SectionBar<K extends string>({
  sections,
  active,
  onChange,
  menu,
  docked = false,
}: {
  docked?: boolean;
  sections: BarSection<K>[];
  active: K;
  onChange: (next: K) => void;
  /** Empty → the menu says there is nothing here yet. */
  menu: MenuItem[];
}) {
  const { t } = useI18n();
  const content = (
    <>
      <BarMenu
        label={t("shifts.menu")}
        accent="coral"
        emptyText={t("shifts.menuEmpty")}
        items={menu.map((item) => ({ key: item.labelKey, label: t(item.labelKey), onSelect: item.onSelect }))}
      />
      <BarDivider />
      <BarSegments
        accent="coral"
        active={active}
        onChange={onChange}
        segments={sections.map((s) => ({
          key: s.key,
          label: t(s.labelKey),
          ariaLabel: s.ariaKey ? t(s.ariaKey) : undefined,
        }))}
      />
    </>
  );
  // Docked: the dock is the sticky element; the bar keeps its <nav> landmark.
  if (docked)
    return (
      <nav aria-label={t("shifts.sectionsLabel")}>
        <FloatingBar docked>{content}</FloatingBar>
      </nav>
    );
  return <FloatingBar label={t("shifts.sectionsLabel")}>{content}</FloatingBar>;
}
