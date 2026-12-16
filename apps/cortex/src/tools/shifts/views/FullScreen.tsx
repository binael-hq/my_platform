"use client";

/**
 * Shifts full screen (Standard §2 `views/FullScreen.tsx`, §8) — picks what to
 * show from WHO the user is (two flags from the page) and WHERE they are (the
 * URL, `nav.ts`):
 *
 *   manager (org admin)      → the stage-1 sections (Shifts / Employees /
 *                              Positions) + the week's Availability table
 *                              (stage 2), with the floating section bar; a
 *                              manager who is ALSO in the tool gets "My
 *                              submission" too (their own week, counted in
 *                              the table like everyone else).
 *   employee in the tool     → their own bar (EmployeeBar): "My schedule"
 *                              (MyScheduleScreen, the default — stage 3),
 *                              "My submission" (EmployeeWeekScreen) and
 *                              "Shifts" (the regular shifts, read-only).
 *   neither                  → "you're not in the shifts tool".
 *   personal space (any)     → "the tool works inside a business" + create
 *                              one (stage 3) — checked first.
 *
 * `isAdmin` / `isEmployee` only decide what to OFFER (like time_entries'
 * isAdmin): RLS still gates every row — reads are open to the org, writes need
 * `shifts.manage`.
 */
import { useState } from "react";
import type { ToolViewProps } from "@/tools";
import { useShiftsNav, shiftsHref } from "../nav";
import { PositionsScreen } from "./PositionsScreen";
import { EmployeesScreen } from "./EmployeesScreen";
import { ShiftsScreen } from "./ShiftsScreen";
import { ShiftEditScreen } from "./ShiftEditScreen";
import { EmployeeBar, ShiftsBar } from "./ShiftsBar";
import { EmployeeWeekScreen } from "./EmployeeWeekScreen";
import { EmployeeShiftsScreen } from "./EmployeeShiftsScreen";
import { QuestionsScreen } from "./QuestionsScreen";
import { NotInToolScreen } from "./NotInToolScreen";
import { PersonalSpaceScreen } from "./PersonalSpaceScreen";
import { AvailabilityScreen } from "./AvailabilityScreen";
import { ScheduleScreen } from "./ScheduleScreen";
import { MyScheduleScreen } from "./MyScheduleScreen";
import { WeekBoardScreen } from "./WeekBoardScreen";

// userId/orgId arrive as props but are NOT sent to the action — the server
// derives identity from the session cookie. The two flags are widened LOCALLY
// (the shared ToolViewProps type stays untouched), exactly as time_entries does.
export function FullScreen({
  orgId,
  isAdmin,
  isEmployee,
  isPersonal = false,
}: ToolViewProps & { isAdmin: boolean; isEmployee: boolean; isPersonal?: boolean }) {
  const {
    section,
    employeeSection,
    day,
    shiftId,
    add,
    week,
    go,
    goEmployee,
    goMySubmission,
    setDay,
    setDayKeep,
    setWeek,
    openShift,
    clearAdd,
    focus,
    edit,
    openScheduleDay,
  } = useShiftsNav();
  // The manager's bottom dock: a slot right above the bar for a screen's main
  // action ("Publish to employees") — orders' dock pattern. The schedule
  // screen renders into it with a portal.
  const [dock, setDock] = useState<HTMLDivElement | null>(null);

  if (isPersonal) return <PersonalSpaceScreen />;

  if (!isAdmin) {
    if (!isEmployee) return <NotInToolScreen />;
    return (
      <>
        <div key={employeeSection} className="contents">
          {employeeSection === "week" ? (
            <EmployeeShiftsScreen />
          ) : employeeSection === "mine" ? (
            <EmployeeWeekScreen week={week} onWeekChange={setWeek} />
          ) : (
            <MyScheduleScreen week={week} onGoSubmit={goMySubmission} />
          )}
        </div>
        <EmployeeBar section={employeeSection} onChange={goEmployee} />
      </>
    );
  }

  // `?view=mine` from a manager who is not in the tool falls back to Shifts.
  const current = section === "mine" && !isEmployee ? "shifts" : section;

  let screen;
  switch (current) {
    case "mine":
      screen = <EmployeeWeekScreen week={week} onWeekChange={setWeek} />;
      break;
    case "questions":
      screen = <QuestionsScreen />;
      break;
    case "positions":
      screen = <PositionsScreen />;
      break;
    case "employees":
      screen = <EmployeesScreen orgId={orgId} />;
      break;
    case "schedule":
      screen = (
        <ScheduleScreen
          orgId={orgId}
          week={week}
          day={day}
          onDayChange={setDayKeep}
          focus={focus}
          edit={edit}
          dock={dock}
          onOpenTemplate={openShift}
        />
      );
      break;
    case "availability":
      screen = <AvailabilityScreen week={week} onWeekChange={setWeek} />;
      break;
    case "shifts":
      screen = (
        <WeekBoardScreen
          orgId={orgId}
          week={week}
          onWeekChange={setWeek}
          onOpenDay={openScheduleDay}
          onOpenTemplate={openShift}
          dock={dock}
        />
      );
      break;
    case "regular":
      screen = shiftId ? (
        <ShiftEditScreen shiftId={shiftId} onGoToPositions={() => go("positions")} />
      ) : (
        <ShiftsScreen
          orgId={orgId}
          day={day}
          onDayChange={setDay}
          onOpenShift={openShift}
          openAdd={add}
          onAddOpened={clearAdd}
        />
      );
      break;
  }

  return (
    <>
      {/* Keyed by section (+ open shift) so per-screen state (open forms,
          armed deletes) resets when switching — but NOT by day, so picking a
          day keeps the day view mounted. */}
      <div key={`${shiftsHref(current)}|${shiftId ?? ""}`} className="contents">
        {screen}
      </div>
      {/* The bottom dock: orders' `sticky bottom-sm` + `mt-auto`, holding the
          screen's action slot (empty unless a screen fills it) and the bar. */}
      <div className="sticky bottom-sm z-40 mt-auto flex shrink-0 flex-col items-center gap-xs">
        <div ref={setDock} className="flex w-full flex-col items-center gap-xs empty:hidden" />
        {/* The day view belongs to "Shifts" (it is opened from its board). */}
        <ShiftsBar section={current === "schedule" ? "shifts" : current} onChange={go} showMine={isEmployee} docked />
      </div>
    </>
  );
}
