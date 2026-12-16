"use client";

/**
 * Where the user is inside the shifts tool — kept in the URL's query string so
 * the phone's back button and a refresh behave (same approach as orders/nav.ts):
 *
 *   (none) / ?week=<Sun> → (manager) "Shifts" = the schedule by weeks: a weekly
 *                          board (stage 3 follow-up; was the regular shifts)
 *   ?view=schedule       → (manager) one day of a week's schedule — opened from a
 *                          board cell: `week`, `day` (0-6), `focus` (the shift to
 *                          scroll to), `edit=1` (open that shift's ✎ sheet)
 *   ?view=regular&day=<0-6> → the REGULAR weekly shifts (now in ☰);
 *                          `day` = selected weekday
 *   ?view=regular&day=<0-6>&add=1 → the same, with "Add shift" open (Home's
 *                          "+"). A ONE-TIME signal: the screen removes `add`
 *                          (replaceState) once the dialog is open
 *   ?shift=<id>          → one regular shift's edit screen. Old links without
 *                          `view` that carry `shift` or `add` still open the
 *                          regular shifts.
 *   ?view=employees      → employees in the tool
 *   ?view=positions      → job positions
 *   ?view=availability   → (manager) the week's availability table
 *   ?view=mine           → (manager who is also an employee) their own week
 *   ?view=questions      → (manager) the submission questions (from the menu)
 *
 * An EMPLOYEE's sections (their own bar): (none) → "My schedule" (stage 3,
 * the default — decision 2); ?view=mine → "My submission"; ?view=week → the
 * week's regular shifts, read-only. Future employee sections (hours, pay,
 * history) are new EmployeeSection values here.
 *   ?week=<YYYY-MM-DD>   → the chosen week (its Sunday) on the employee's screen /
 *                          the availability table; absent = the screen's default
 *                          (the old `?week=next` is still understood)
 *
 * Switching section or opening a shift PUSHES a history entry (back returns).
 * Picking a day or a week REPLACES the current entry — back must not walk
 * through them.
 * `window.history.pushState/replaceState` are synced by Next into
 * `useSearchParams` with no server round-trip.
 */
import { useCallback } from "react";
import { useSearchParams } from "next/navigation";

/** The tool's route (matches `TOOL_VIEWS.shifts.route`). */
export const SHIFTS_ROUTE = "/tools/shifts";

export type ShiftsSection =
  | "shifts"
  | "regular"
  | "employees"
  | "positions"
  | "availability"
  | "schedule"
  | "mine"
  | "questions";

/** An employee's sections. "schedule" (My schedule) is the default; "mine" is
 * their submission. */
export type EmployeeSection = "schedule" | "mine" | "week";

/** Exported: "My schedule"'s submission strip links to ?view=mine&week=… */
export function employeeHref(section: EmployeeSection): string {
  return section === "schedule" ? "" : `?view=${section}`;
}

/** The week asked for in the URL: a Sunday ("YYYY-MM-DD"), "next", or null =
 * the screen's default. Each screen resolves it against the weeks it offers. */
export type WeekChoice = string | null;

export function shiftsHref(section: ShiftsSection): string {
  return section === "shifts" ? "" : `?view=${section}`;
}

/** Opens the tool on `weekday` with "Add shift" already open (Home's "+"). */
export function shiftsAddHref(weekday: number): string {
  return `?view=regular&day=${weekday}&add=1`;
}

/** One day of a week's schedule, focused on a shift (a board cell). */
export function scheduleDayHref(weekStart: string, weekday: number, focus?: string, edit = false): string {
  const q = new URLSearchParams({ view: "schedule", week: weekStart, day: String(weekday) });
  if (focus) q.set("focus", focus);
  if (focus && edit) q.set("edit", "1");
  return `?${q.toString()}`;
}

/** One shift's edit screen. */
export function shiftHref(id: string): string {
  return `?shift=${encodeURIComponent(id)}`;
}

export function useShiftsNav() {
  const params = useSearchParams();
  const view = params.get("view");
  const shiftId = params.get("shift");
  const dayParam = params.get("day");
  const day = dayParam !== null && /^[0-6]$/.test(dayParam) ? Number(dayParam) : null;
  const add = params.get("add") === "1";
  const weekParam = params.get("week");
  const week: WeekChoice =
    weekParam === "next" || (weekParam !== null && /^\d{4}-\d{2}-\d{2}$/.test(weekParam)) ? weekParam : null;

  const focus = params.get("focus");
  const edit = params.get("edit") === "1";
  const section: ShiftsSection =
    view === "regular" || (view === null && (shiftId !== null || add || day !== null))
      ? "regular"
      : view === "employees" ||
    view === "positions" ||
    view === "availability" ||
    view === "schedule" ||
    view === "mine" ||
    view === "questions"
      ? view
      : "shifts";

  const push = useCallback((query: string) => {
    window.history.pushState(null, "", `${window.location.pathname}${query}`);
  }, []);

  const go = useCallback((next: ShiftsSection) => push(shiftsHref(next)), [push]);
  const goEmployee = useCallback((next: EmployeeSection) => push(employeeHref(next)), [push]);
  /** "My schedule"'s submission strip → "My submission" on that week. */
  const goMySubmission = useCallback(
    (weekStart: string) => push(`${employeeHref("mine")}&week=${weekStart}`),
    [push],
  );
  const employeeSection: EmployeeSection = view === "week" ? "week" : view === "mine" ? "mine" : "schedule";

  /** The regular shifts' day strip (REPLACES, keeps the section). */
  const setDay = useCallback((weekday: number) => {
    window.history.replaceState(null, "", `${window.location.pathname}?view=regular&day=${weekday}`);
  }, []);

  /** A board cell → that day of the week's schedule (PUSHES: back returns). */
  const openScheduleDay = useCallback(
    (weekStart: string, weekday: number, focusId?: string, editIt = false) =>
      push(scheduleDayHref(weekStart, weekday, focusId, editIt)),
    [push],
  );

  /** Keeps the section and week, replaces the day (no history entry) — the
   * schedule's day strip. */
  const setDayKeep = useCallback((weekday: number) => {
    const next = new URLSearchParams(window.location.search);
    next.set("day", String(weekday));
    // A jump target / open sheet belongs to the day it came with.
    next.delete("focus");
    next.delete("edit");
    window.history.replaceState(null, "", `${window.location.pathname}?${next.toString()}`);
  }, []);

  const openShift = useCallback((id: string) => push(shiftHref(id)), [push]);

  /** Keeps the section (`view`), replaces the week (no history entry). */
  const setWeek = useCallback((next: WeekChoice) => {
    const params = new URLSearchParams(window.location.search);
    if (next) params.set("week", next);
    else params.delete("week");
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}`,
    );
  }, []);

  /** Drops the one-time `add` signal, keeping the day (REPLACES — no new entry). */
  const clearAdd = useCallback(() => {
    const next = new URLSearchParams(window.location.search);
    next.delete("add");
    // An old link (?day=&add=1, no view) must stay on the regular shifts.
    if (!next.has("view") && !next.has("shift")) next.set("view", "regular");
    const query = next.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}`,
    );
  }, []);

  return {
    section,
    day,
    shiftId: section === "regular" ? shiftId : null,
    add: section === "regular" && !shiftId && add,
    focus: section === "schedule" ? focus : null,
    edit: section === "schedule" && edit,
    openScheduleDay,
    week,
    employeeSection,
    go,
    goEmployee,
    goMySubmission,
    setDay,
    setDayKeep,
    setWeek,
    openShift,
    clearAdd,
  };
}
