/**
 * Weekly schedule rules (stage 3) — PURE, shared by the server logic and the
 * screens (and later the AI, as its rules), like `deadline.ts`.
 *
 *   planFromTemplates  — "create the schedule from the regular shifts": one
 *                        dated shift per template, its requirements copied.
 *   isOneOff /
 *   isChangedThisWeek  — the card's labels, from the schedule's OWN timestamps
 *                        (never from the current regular shifts: the schedule
 *                        is a copy, decision 8).
 *   availabilityOf     — what an employee marked for a dated shift's template.
 *   scheduleAlerts     — the two NON-blocking alerts: assigned despite
 *                        "cannot", and missing people.
 *
 * Dates are "YYYY-MM-DD" calendar days, computed in UTC arithmetic so the
 * server (UTC) and a phone in any zone agree.
 */

export type ScheduleStatus = "draft" | "published";

export interface Schedule {
  id: string;
  /** The week's Sunday, "YYYY-MM-DD". */
  weekStart: string;
  status: ScheduleStatus;
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  /** ISO instant. The shifts copied from the regular shifts carry this exact
   * created_at too — that is how a later (one-off) shift is told apart. */
  createdAt: string;
  /** ISO instant — bumped when a shift is deleted from it (an EMPTY schedule
   * the manager emptied is told apart from a create still filling it). */
  updatedAt: string;
}

/** A shift on a real date in a schedule (a shift_schedule_shifts row). */
export interface ScheduleShift {
  id: string;
  scheduleId: string;
  /** "YYYY-MM-DD", inside the schedule's week. */
  date: string;
  /** The regular shift it was copied from; null = a one-off shift (or its
   * template was deleted since). */
  templateId: string | null;
  name: string;
  /** "HH:MM"; an end earlier than the start = ends the next day. */
  startTime: string;
  endTime: string;
  /** ISO instants. updatedAt is bumped by every edit of the shift or of its
   * requirements (part 3) — later than createdAt = "changed this week". */
  createdAt: string;
  updatedAt: string;
}

/** How many of one position a dated shift needs (shift_schedule_requirements). */
export interface ScheduleRequirement {
  id: string;
  scheduleShiftId: string;
  positionId: string;
  requiredCount: number;
}

export type AssignmentSource = "manual" | "ai" | "swap";

/** One employee in one position on one dated shift (shift_assignments). */
export interface Assignment {
  id: string;
  scheduleShiftId: string;
  employeeId: string;
  positionId: string;
  isShiftLead: boolean;
  source: AssignmentSource;
}

/** The minimal template / requirement shapes the copy needs. */
export interface TemplateLike {
  id: string;
  weekday: number;
  name: string;
  startTime: string;
  endTime: string;
}
export interface TemplateRequirementLike {
  templateId: string;
  positionId: string;
  requiredCount: number;
}

/** "YYYY-MM-DD" + n days, in UTC calendar arithmetic (no DST surprises). */
export function addIsoDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) + days * 86_400_000);
  return t.toISOString().slice(0, 10);
}

/** The 7 dates of the week starting on `weekStart` (Sunday first). */
export function weekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addIsoDays(weekStart, i));
}

/** 0 = Sunday … 6 = Saturday, for a "YYYY-MM-DD" date. */
export function weekdayOfIso(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
}

export interface PlannedShift {
  date: string;
  templateId: string;
  name: string;
  startTime: string;
  endTime: string;
  requirements: Array<{ positionId: string; requiredCount: number }>;
}

/** One dated shift per template, requirements copied, ordered by date then
 * start time then name. Templates outside 0–6 are skipped. */
export function planFromTemplates(
  weekStart: string,
  templates: readonly TemplateLike[],
  requirements: readonly TemplateRequirementLike[],
): PlannedShift[] {
  return templates
    .filter((t) => Number.isInteger(t.weekday) && t.weekday >= 0 && t.weekday <= 6)
    .map((t) => ({
      date: addIsoDays(weekStart, t.weekday),
      templateId: t.id,
      name: t.name,
      startTime: t.startTime,
      endTime: t.endTime,
      requirements: requirements
        .filter((r) => r.templateId === t.id && r.requiredCount > 0)
        .map((r) => ({ positionId: r.positionId, requiredCount: r.requiredCount })),
    }))
    .sort(compareShifts);
}

/** Date, then start time, then name — the order every list uses. */
export function compareShifts(
  a: { date: string; startTime: string; name: string },
  b: { date: string; startTime: string; name: string },
): number {
  return (
    a.date.localeCompare(b.date) ||
    a.startTime.localeCompare(b.startTime) ||
    a.name.localeCompare(b.name)
  );
}

/** Is `iso` one of the 7 days of the week starting on `weekStart`? */
export function isInWeek(iso: string, weekStart: string): boolean {
  return weekDates(weekStart).includes(iso);
}

/** Same instant? (The DB's "+00:00" and JS's "Z" spell it differently.) */
const sameInstant = (a: string, b: string) => Date.parse(a) === Date.parse(b);

/** A shift added to the schedule AFTER it was created from the regular shifts
 * ("one-off"). A copied shift whose regular shift was deleted since keeps its
 * copy timestamp, so it is NOT mistaken for a one-off. */
export function isOneOff(shift: ScheduleShift, schedule: Schedule): boolean {
  return !sameInstant(shift.createdAt, schedule.createdAt);
}

/** "Changed for this week only": a COPIED shift edited after it was copied
 * (its hours, name or requirements — every edit bumps updatedAt). Changing the
 * regular shift later does NOT mark it: the schedule is a copy. */
export function isChangedThisWeek(shift: ScheduleShift, schedule: Schedule): boolean {
  return !isOneOff(shift, schedule) && Date.parse(shift.updatedAt) > Date.parse(shift.createdAt);
}

/** A real calendar day "YYYY-MM-DD" (rejects 2026-02-30, which Date rolls over). */
export function isRealIsoDay(iso: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && addIsoDays(iso, 0) === iso;
}

/** One position's staffing on a dated shift: needed vs assigned. */
export interface PositionStaffing {
  positionId: string;
  required: number;
  assigned: number;
  /** required − assigned, never below 0. */
  missing: number;
}

/** Per position of a dated shift: its requirement rows, plus any position that
 * has assignments but no requirement (required 0). In `positionOrder` order. */
export function shiftStaffing(
  shiftId: string,
  requirements: readonly ScheduleRequirement[],
  assignments: readonly Assignment[],
  positionOrder: readonly string[],
): PositionStaffing[] {
  const required = new Map<string, number>();
  for (const r of requirements) if (r.scheduleShiftId === shiftId) required.set(r.positionId, r.requiredCount);
  const assigned = new Map<string, number>();
  for (const a of assignments)
    if (a.scheduleShiftId === shiftId) assigned.set(a.positionId, (assigned.get(a.positionId) ?? 0) + 1);
  const ids = new Set([...required.keys(), ...assigned.keys()]);
  const rank = (id: string) => {
    const i = positionOrder.indexOf(id);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...ids]
    .sort((a, b) => rank(a) - rank(b))
    .map((positionId) => {
      const req = required.get(positionId) ?? 0;
      const got = assigned.get(positionId) ?? 0;
      return { positionId, required: req, assigned: got, missing: Math.max(0, req - got) };
    });
}

/** What an employee said about a dated shift (stage 2 marks are per REGULAR
 * shift, so the dated shift's template decides):
 *   prefer / can / cannot — they submitted (no mark = can);
 *   none    — they did not submit for the week;
 *   unknown — the shift has no regular shift (one-off, or its regular shift
 *             was deleted): there is nothing to have marked. */
export type Availability = "prefer" | "can" | "none" | "cannot" | "unknown";

/** The assign sheet's group order: best first, "can't" last (still allowed). */
export const AVAILABILITY_ORDER: readonly Availability[] = ["prefer", "can", "unknown", "none", "cannot"];

export function availabilityFor(
  employeeId: string,
  templateId: string | null,
  submissions: ReadonlyArray<{ id: string; employeeId: string; submittedAt: string | null }>,
  marks: ReadonlyArray<{ submissionId: string; templateId: string; mark: "cannot" | "prefer" }>,
): Availability {
  if (templateId === null) return "unknown";
  const submission = submissions.find((s) => s.employeeId === employeeId);
  if (!submission || submission.submittedAt === null) return "none";
  const mark = marks.find((m) => m.submissionId === submission.id && m.templateId === templateId)?.mark;
  return mark ?? "can";
}

/** How many dated shifts each employee is assigned to this week (info only —
 * no max alert in the pilot). */
export function shiftsPerEmployee(assignments: readonly Assignment[]): Map<string, number> {
  const shiftsOf = new Map<string, Set<string>>();
  for (const a of assignments) {
    const set = shiftsOf.get(a.employeeId) ?? new Set<string>();
    set.add(a.scheduleShiftId);
    shiftsOf.set(a.employeeId, set);
  }
  return new Map([...shiftsOf].map(([id, set]) => [id, set.size]));
}

/** One of the two NON-blocking alerts (computed on every load, never stored):
 *   missing — a position on a dated shift has fewer people than needed;
 *   cannot  — someone was assigned to a shift they marked "can't". */
export type ScheduleAlert =
  | { kind: "missing"; date: string; shiftId: string; positionId: string; missing: number }
  | { kind: "cannot"; date: string; shiftId: string; positionId: string; employeeId: string; assignmentId: string };

/** Every alert of the week, in schedule order (day, start, name, then the
 * position order; within a position, "missing" first). `availability` is the
 * same lookup the chips use (availabilityFor over the week's submissions). */
export function scheduleAlerts(
  shifts: readonly ScheduleShift[],
  requirements: readonly ScheduleRequirement[],
  assignments: readonly Assignment[],
  availability: (employeeId: string, templateId: string | null) => Availability,
  positionOrder: readonly string[],
): ScheduleAlert[] {
  const alerts: ScheduleAlert[] = [];
  for (const shift of [...shifts].sort(compareShifts)) {
    for (const p of shiftStaffing(shift.id, requirements, assignments, positionOrder)) {
      if (p.missing > 0)
        alerts.push({ kind: "missing", date: shift.date, shiftId: shift.id, positionId: p.positionId, missing: p.missing });
      for (const a of assignments) {
        if (a.scheduleShiftId !== shift.id || a.positionId !== p.positionId) continue;
        if (availability(a.employeeId, shift.templateId) === "cannot")
          alerts.push({
            kind: "cannot",
            date: shift.date,
            shiftId: shift.id,
            positionId: p.positionId,
            employeeId: a.employeeId,
            assignmentId: a.id,
          });
      }
    }
  }
  return alerts;
}
