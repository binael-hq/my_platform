/**
 * Shifts — internal business logic (Standard §2 `logic.ts`).
 *
 * The ONLY place shifts touches its data. Tool tables go through the provided
 * `CortexDb` (never raw SQL); it receives `ctx` from the shell and never fetches
 * identity itself.
 *
 * Stage 1: POSITIONS (part 1), EMPLOYEES in the tool + which positions each can
 * fill (part 2), the WEEKLY SHIFT TEMPLATES with "copy a day to all days"
 * (part 3), and STAFFING REQUIREMENTS — how many of each position a shift
 * needs (part 4). Stage 2 (availability): `myAccess` (who the acting user is
 * to the tool), then the EMPLOYEE's OWN week — read in one call (`myWeek`),
 * marks saved one tap at a time (`setMark`), the built-in questions
 * (`setAnswers`), "Submit" (`submitWeek`), and the MANAGER's view of a
 * week (`weekOverview`). The
 * deadline is enforced HERE (`assertOpen`), not in RLS — see deadline.ts.
 *
 * THE ORG MEMBER LIST (manager only) comes from `listOrgMembersWithContacts`
 * (lib/org-members.ts; ARCHITECTURE.md #60 — emails reach the org admin only),
 * through the SAME per-user RLS client the staff tool uses (`getRls`, injected —
 * see staff/logic.ts for why a logic takes `getRls` rather than the CortexDb).
 * The memberships SELECT policy already hides soft-deleted memberships, so
 * someone who LEFT the org is simply not in that list — and the views hide any
 * shift_employees row whose user is not in it (decision: hide, don't delete).
 *
 * RLS is the enforcement point: reads are open to the org tree, every write
 * needs `shifts.manage` (managers). The `org_id` filters are CONTEXT filters.
 * Writes do not set `visibility` — it defaults to 'org'.
 *
 * Stage 3 (the weekly SCHEDULE): `getSchedule` reads a week's schedule with its
 * dated shifts, requirements and assignments; `createSchedule` copies the
 * regular shifts into a new DRAFT (pure rules in schedule.ts). A draft is
 * hidden from employees BY RLS (the schedule's read policy), not by the screen.
 */
import type { SupabaseClient } from "@platform/db";
import { ADMIN_ONLY_DENIED, listOrgMembersWithContacts } from "@/lib/org-members";
import { safeRandomUUID, type Ctx, type CortexDb, type DbRow } from "@platform/cortex-core";
import { isWeekOpenFor, openWeeks } from "./deadline";
import {
  isInWeek,
  planFromTemplates,
  type Assignment,
  type Schedule,
  type ScheduleRequirement,
  type ScheduleShift,
} from "./schedule";
import { ANSWER_NUMBER_MAX, ANSWER_TEXT_MAX } from "./intents";

export const POSITIONS_TABLE = "shift_positions";
export const EMPLOYEES_TABLE = "shift_employees";
export const EMPLOYEE_POSITIONS_TABLE = "shift_employee_positions";
export const TEMPLATES_TABLE = "shift_templates";
export const REQUIREMENTS_TABLE = "shift_requirements";
// Stage 2 (migrations 20261022000001–06).
export const WEEKS_TABLE = "shift_weeks";
export const SUBMISSIONS_TABLE = "shift_submissions";
export const MARKS_TABLE = "shift_availability_marks";
export const REOPENS_TABLE = "shift_week_reopens";
export const QUESTIONS_TABLE = "shift_questions";
// Stage 3 — the weekly schedule (20261217000002–05).
export const SCHEDULES_TABLE = "shift_schedules";
export const SCHEDULE_SHIFTS_TABLE = "shift_schedule_shifts";
export const SCHEDULE_REQUIREMENTS_TABLE = "shift_schedule_requirements";
export const ASSIGNMENTS_TABLE = "shift_assignments";

export type AccessLevel = "employee" | "shift_lead";

export interface Position {
  id: string;
  name: string;
  /** Display order (ascending). Ties sort by name. */
  position: number;
}

/** An ACTIVE member of the org (soft-deleted memberships are already excluded). */
export interface OrgMember {
  userId: string;
  email: string;
  displayName: string | null;
  /** Holds an admin role in this org (a manager) — the "joined but not in the
   * tool" banner counts only non-managers. */
  isAdmin: boolean;
}

/** A member taking part in shifts (a shift_employees row). */
export interface Employee {
  id: string;
  userId: string;
  accessLevel: AccessLevel;
  /** Stage 3: when the manager marked them "left" (ISO); null = active. A left
   * employee keeps the row (past schedules), but is not offered anywhere new. */
  leftAt: string | null;
}

/** "Left" / "Return" (stage 3) — replaces deleting an employee. */
export interface SetEmployeeLeftInput {
  id: string;
  left: boolean;
}

/** One "employee can fill position" link (a shift_employee_positions row). */
export interface EmployeePosition {
  id: string;
  employeeId: string;
  positionId: string;
}

/** A recurring weekly shift (a shift_templates row). */
export interface ShiftTemplate {
  id: string;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
  name: string;
  /** "HH:MM" local time. */
  startTime: string;
  /** "HH:MM" local time; earlier than startTime = ends the next day. */
  endTime: string;
  /** ISO instant — later than an employee's submittedAt means "changed after
   * they submitted" (stage 2). */
  updatedAt: string;
}

/** How many people of one position a shift needs (a shift_requirements row). */
export interface ShiftRequirement {
  id: string;
  templateId: string;
  positionId: string;
  requiredCount: number;
}

/** The manager's settings for one week (a shift_weeks row). No row = defaults. */
export interface ShiftWeek {
  id: string;
  /** The week's Sunday, "YYYY-MM-DD". */
  weekStart: string;
  /** ISO instant. */
  deadlineAt: string;
}

/** "Reopen for one employee" (a shift_week_reopens row). */
export interface WeekReopen {
  id: string;
  employeeId: string;
  weekStart: string;
  /** ISO instant. */
  reopenedUntil: string;
}

export type DoubleShift = "yes" | "no" | "if_needed";

/** One employee's weekly submission (a shift_submissions row). */
export interface Submission {
  id: string;
  employeeId: string;
  weekStart: string;
  minShifts: number | null;
  maxShifts: number | null;
  doubleShift: DoubleShift | null;
  note: string;
  /** shift_questions.id → answer. */
  answers: Record<string, boolean | number | string>;
  /** ISO instant; null = saved, not submitted. */
  submittedAt: string | null;
  /** ISO instant — later than submittedAt means "changed since submitting". */
  updatedAt: string;
}

/** A mark on one shift. No row = can. */
export type Mark = "cannot" | "prefer";
export interface AvailabilityMark {
  id: string;
  submissionId: string;
  templateId: string;
  mark: Mark;
}

/** Everything the employee's week screen needs, in one read. */
export interface MyWeek {
  week: ShiftWeek | null;
  reopen: WeekReopen | null;
  submission: Submission | null;
  marks: AvailabilityMark[];
}

export interface WeekInput {
  /** The week's Sunday, "YYYY-MM-DD". */
  weekStart: string;
}
export interface SetMarkInput extends WeekInput {
  templateId: string;
  /** "can" removes the mark (no row). */
  mark: Mark | "can";
}
export interface SetMarkResult {
  submissionId: string;
  mark: AvailabilityMark | null;
  /** The submission's new updated_at — the SERVER's clock, so "changed since
   * submitting" never depends on the phone's clock. */
  updatedAt: string;
}
/** The built-in questions' answers. Only the fields sent are changed; min and
 * max always travel together (the pair is validated as one). */
export interface SetAnswersInput extends WeekInput {
  minShifts?: number | null;
  maxShifts?: number | null;
  doubleShift?: DoubleShift | null;
  note?: string;
}
export interface SetAnswersResult {
  submissionId: string;
  updatedAt: string;
}
export interface SubmitWeekResult {
  submissionId: string;
  submittedAt: string;
}

/** The manager's view of one week: everyone's submissions and marks (RLS: an
 * org admin reads every private row; a plain member would get only their own). */
export interface WeekOverview {
  week: ShiftWeek | null;
  submissions: Submission[];
  marks: AvailabilityMark[];
  /** Per-employee reopens for this week (any, current or expired). */
  reopens: WeekReopen[];
}

/** The manager's own question for the weekly submission (part 7) — a
 * shift_questions row. Never deleted from the UI, only turned off: answers on
 * submissions keep referring to it by id. */
export type QuestionKind = "yes_no" | "number" | "text";
export interface ShiftQuestion {
  id: string;
  label: string;
  kind: QuestionKind;
  position: number;
  isActive: boolean;
}
export interface CreateQuestionInput {
  label: string;
  kind: QuestionKind;
}
export interface RenameQuestionInput {
  id: string;
  label: string;
}
export interface SetQuestionActiveInput {
  id: string;
  isActive: boolean;
}
export interface ReorderQuestionsInput {
  /** Every question id, in the new order. */
  ids: string[];
}
/** One answer to one of the manager's questions; null clears it. */
export interface SetQuestionAnswerInput extends WeekInput {
  questionId: string;
  value: boolean | number | string | null;
}

/** The manager's week settings (part 6). "Close now" = now; "reopen for
 * everyone" = a later instant. One row per week, created on first use. */
export interface SetWeekDeadlineInput extends WeekInput {
  /** ISO instant. */
  deadlineAt: string;
}
/** "Reopen for one employee" until a FUTURE instant (moving it if one exists). */
export interface ReopenEmployeeInput extends WeekInput {
  employeeId: string;
  /** ISO instant, later than now. */
  until: string;
}

/** The weeks still open for submitting, nearest first (the Sundays, "YYYY-MM-DD"). */
export interface OpenWeeks {
  weeks: string[];
}

/** One person on the employee's published schedule. `name` is the user's
 * display name (null/"" → the screen says "no name"); `former` = no longer a
 * member of the business (their name is not readable any more). Never an email. */
export interface MySchedulePerson {
  employeeId: string;
  name: string | null;
  former: boolean;
}

/** The EMPLOYEE's view of a week's schedule ("My schedule", stage 3 part 6).
 * Only a PUBLISHED schedule — a draft comes back as `published: false` with
 * nothing else (also for a manager who is in the tool). */
export interface MySchedule {
  weekStart: string;
  published: boolean;
  /** The acting user's shift_employees id. */
  meId: string;
  shifts: Array<{ id: string; date: string; name: string; startTime: string; endTime: string }>;
  assignments: Array<{ shiftId: string; employeeId: string; positionId: string }>;
  positions: Array<{ id: string; name: string; position: number }>;
  people: MySchedulePerson[];
}

/** The acting user's standing in the tool (stage 2, part 1: who sees what). */
export interface MyAccess {
  /** Org admin in the active org (from ctx — the shell's convenience flag). */
  isAdmin: boolean;
  /** Has a shift_employees row in the active org. */
  isEmployee: boolean;
}

/** Every list_* takes no input — the org comes from ctx, not the caller. */
export interface ListInput {}
export interface IdInput {
  id: string;
}
export interface CreatePositionInput {
  name: string;
  /** Where to put it — the views send "after the last one". */
  position: number;
}
export interface RenamePositionInput {
  id: string;
  name: string;
}
export interface ReorderPositionsInput {
  /** Every position id, in the new display order. */
  ids: string[];
}
export interface AddEmployeesInput {
  /** Org members to add to the tool (one or "everyone"). */
  userIds: string[];
}
export interface AddEmployeesResult {
  created: Employee[];
  /** userIds whose insert failed (e.g. added meanwhile by someone else). */
  failed: string[];
}
export interface SetAccessLevelInput {
  id: string;
  accessLevel: AccessLevel;
}
export interface AssignPositionInput {
  employeeId: string;
  positionId: string;
}
export interface CreateTemplateInput {
  weekday: number;
  name: string;
  startTime: string;
  endTime: string;
}
export interface UpdateTemplateInput {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
}
export interface SetRequirementInput {
  templateId: string;
  positionId: string;
  /** 0 = "not needed": the row is removed. 1–99 = needed. */
  count: number;
}
export interface CopyDayInput {
  /** The day whose shifts (and their requirements) replace every other day's. */
  weekday: number;
}
export interface CopyDayResult {
  /** Shifts removed from the other days (their requirements went with them). */
  deleted: number;
  /** Shifts created on the other days. */
  created: number;
  /** Requirement rows copied along with them. */
  requirementsCopied: number;
}

/** A week's schedule and everything in it, in one read. No schedule = all empty. */
export interface ScheduleBundle {
  schedule: Schedule | null;
  shifts: ScheduleShift[];
  requirements: ScheduleRequirement[];
  assignments: Assignment[];
}

/** Edit a dated shift for this week only (not its regular shift). */
export interface UpdateScheduleShiftInput {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
}
/** How many of a position a dated shift needs. 0 = not needed (no row). */
export interface SetScheduleRequirementInput {
  scheduleShiftId: string;
  positionId: string;
  count: number;
}
/** A one-off shift on a date of the schedule's week. */
export interface AddOneOffShiftInput {
  scheduleId: string;
  date: string;
  name: string;
  startTime: string;
  endTime: string;
}

/** Assign one employee to one position on a dated shift. */
export interface AssignInput {
  scheduleShiftId: string;
  employeeId: string;
  positionId: string;
}
/** Move an assignment to another position the employee holds. */
export interface ChangeAssignmentPositionInput {
  id: string;
  positionId: string;
}

export interface ShiftsLogic {
  myAccess(input: ListInput, ctx: Ctx): Promise<MyAccess>;

  openWeeks(input: ListInput, ctx: Ctx): Promise<OpenWeeks>;
  myWeek(input: WeekInput, ctx: Ctx): Promise<MyWeek>;
  setMark(input: SetMarkInput, ctx: Ctx): Promise<SetMarkResult>;
  setAnswers(input: SetAnswersInput, ctx: Ctx): Promise<SetAnswersResult>;
  submitWeek(input: WeekInput, ctx: Ctx): Promise<SubmitWeekResult>;
  weekOverview(input: WeekInput, ctx: Ctx): Promise<WeekOverview>;
  setWeekDeadline(input: SetWeekDeadlineInput, ctx: Ctx): Promise<ShiftWeek>;
  reopenEmployee(input: ReopenEmployeeInput, ctx: Ctx): Promise<WeekReopen>;

  listQuestions(input: ListInput, ctx: Ctx): Promise<ShiftQuestion[]>;
  createQuestion(input: CreateQuestionInput, ctx: Ctx): Promise<ShiftQuestion>;
  renameQuestion(input: RenameQuestionInput, ctx: Ctx): Promise<{ id: string }>;
  setQuestionActive(input: SetQuestionActiveInput, ctx: Ctx): Promise<{ id: string }>;
  reorderQuestions(input: ReorderQuestionsInput, ctx: Ctx): Promise<{ count: number }>;
  setQuestionAnswer(input: SetQuestionAnswerInput, ctx: Ctx): Promise<SetAnswersResult>;

  listPositions(input: ListInput, ctx: Ctx): Promise<Position[]>;
  createPosition(input: CreatePositionInput, ctx: Ctx): Promise<{ id: string }>;
  renamePosition(input: RenamePositionInput, ctx: Ctx): Promise<{ id: string }>;
  reorderPositions(input: ReorderPositionsInput, ctx: Ctx): Promise<{ count: number }>;
  deletePosition(input: IdInput, ctx: Ctx): Promise<{ id: string }>;

  listOrgMembers(input: ListInput, ctx: Ctx): Promise<OrgMember[]>;
  listEmployees(input: ListInput, ctx: Ctx): Promise<Employee[]>;
  addEmployees(input: AddEmployeesInput, ctx: Ctx): Promise<AddEmployeesResult>;
  setAccessLevel(input: SetAccessLevelInput, ctx: Ctx): Promise<{ id: string }>;
  setEmployeeLeft(input: SetEmployeeLeftInput, ctx: Ctx): Promise<Employee>;

  listEmployeePositions(input: ListInput, ctx: Ctx): Promise<EmployeePosition[]>;
  listMyPositions(input: ListInput, ctx: Ctx): Promise<Position[]>;
  assignPosition(input: AssignPositionInput, ctx: Ctx): Promise<{ id: string }>;
  unassignPosition(input: IdInput, ctx: Ctx): Promise<{ id: string }>;

  listTemplates(input: ListInput, ctx: Ctx): Promise<ShiftTemplate[]>;
  createTemplate(input: CreateTemplateInput, ctx: Ctx): Promise<{ id: string }>;
  updateTemplate(input: UpdateTemplateInput, ctx: Ctx): Promise<{ id: string }>;
  deleteTemplate(input: IdInput, ctx: Ctx): Promise<{ id: string }>;
  copyDayToAll(input: CopyDayInput, ctx: Ctx): Promise<CopyDayResult>;

  listRequirements(input: ListInput, ctx: Ctx): Promise<ShiftRequirement[]>;
  setRequirement(input: SetRequirementInput, ctx: Ctx): Promise<{ id: string | null }>;

  getSchedule(input: WeekInput, ctx: Ctx): Promise<ScheduleBundle>;
  positionsInSchedules(input: ListInput, ctx: Ctx): Promise<{ positionIds: string[] }>;
  createSchedule(input: WeekInput, ctx: Ctx): Promise<ScheduleBundle>;
  updateScheduleShift(input: UpdateScheduleShiftInput, ctx: Ctx): Promise<ScheduleBundle>;
  setScheduleRequirement(input: SetScheduleRequirementInput, ctx: Ctx): Promise<ScheduleBundle>;
  deleteScheduleShift(input: IdInput, ctx: Ctx): Promise<ScheduleBundle>;
  addOneOffShift(input: AddOneOffShiftInput, ctx: Ctx): Promise<ScheduleBundle & { createdId: string }>;
  assign(input: AssignInput, ctx: Ctx): Promise<ScheduleBundle>;
  unassign(input: IdInput, ctx: Ctx): Promise<ScheduleBundle>;
  changeAssignmentPosition(input: ChangeAssignmentPositionInput, ctx: Ctx): Promise<ScheduleBundle>;
  /** Employee: the week's PUBLISHED schedule, names only ("My schedule"). */
  mySchedule(input: WeekInput, ctx: Ctx): Promise<MySchedule>;
  /** Manager: publish the week's schedule — from now on employees can read it. */
  publishSchedule(input: WeekInput, ctx: Ctx): Promise<ScheduleBundle>;
}

/** The event-bus surface the logic needs (from `@platform/cortex-core`). */
type Emit = (type: string, payload: unknown, ctx: Ctx) => Promise<void>;

function toPosition(row: DbRow): Position {
  return { id: String(row.id), name: String(row.name), position: Number(row.position ?? 0) };
}

function toEmployee(row: DbRow): Employee {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    accessLevel: row.access_level === "shift_lead" ? "shift_lead" : "employee",
    leftAt: row.left_at == null ? null : String(row.left_at),
  };
}

function toEmployeePosition(row: DbRow): EmployeePosition {
  return {
    id: String(row.id),
    employeeId: String(row.employee_id),
    positionId: String(row.position_id),
  };
}

/** Postgres `time` comes back as "HH:MM:SS" — the app works in "HH:MM". */
const hhmm = (v: unknown) => String(v ?? "").slice(0, 5);

function toTemplate(row: DbRow): ShiftTemplate {
  return {
    id: String(row.id),
    weekday: Number(row.weekday),
    name: String(row.name),
    startTime: hhmm(row.start_time),
    endTime: hhmm(row.end_time),
    updatedAt: String(row.updated_at ?? ""),
  };
}

function toRequirement(row: DbRow): ShiftRequirement {
  return {
    id: String(row.id),
    templateId: String(row.template_id),
    positionId: String(row.position_id),
    requiredCount: Number(row.required_count),
  };
}

/** Postgres `date` comes back as "YYYY-MM-DD" (sometimes longer) — keep the date. */
const isoDay = (v: unknown) => String(v ?? "").slice(0, 10);

function toWeek(row: DbRow): ShiftWeek {
  return { id: String(row.id), weekStart: isoDay(row.week_start), deadlineAt: String(row.deadline_at) };
}

function toReopen(row: DbRow): WeekReopen {
  return {
    id: String(row.id),
    employeeId: String(row.employee_id),
    weekStart: isoDay(row.week_start),
    reopenedUntil: String(row.reopened_until),
  };
}

function toSubmission(row: DbRow): Submission {
  const ds = row.double_shift;
  return {
    id: String(row.id),
    employeeId: String(row.employee_id),
    weekStart: isoDay(row.week_start),
    minShifts: row.min_shifts == null ? null : Number(row.min_shifts),
    maxShifts: row.max_shifts == null ? null : Number(row.max_shifts),
    doubleShift: ds === "yes" || ds === "no" || ds === "if_needed" ? ds : null,
    note: row.note == null ? "" : String(row.note),
    answers:
      row.answers && typeof row.answers === "object"
        ? (row.answers as Record<string, boolean | number | string>)
        : {},
    submittedAt: row.submitted_at == null ? null : String(row.submitted_at),
    updatedAt: String(row.updated_at),
  };
}

function toQuestion(row: DbRow): ShiftQuestion {
  const kind = row.kind === "number" || row.kind === "text" ? row.kind : "yes_no";
  return {
    id: String(row.id),
    label: String(row.label),
    kind,
    position: Number(row.position ?? 0),
    isActive: row.is_active !== false,
  };
}

function toMark(row: DbRow): AvailabilityMark {
  return {
    id: String(row.id),
    submissionId: String(row.submission_id),
    templateId: String(row.template_id),
    mark: row.mark === "prefer" ? "prefer" : "cannot",
  };
}

function toSchedule(row: DbRow): Schedule {
  return {
    id: String(row.id),
    weekStart: isoDay(row.week_start),
    status: row.status === "published" ? "published" : "draft",
    firstPublishedAt: row.first_published_at == null ? null : String(row.first_published_at),
    lastPublishedAt: row.last_published_at == null ? null : String(row.last_published_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function toScheduleShift(row: DbRow): ScheduleShift {
  return {
    id: String(row.id),
    scheduleId: String(row.schedule_id),
    date: isoDay(row.shift_date),
    templateId: row.template_id == null ? null : String(row.template_id),
    name: String(row.name),
    startTime: hhmm(row.start_time),
    endTime: hhmm(row.end_time),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function toScheduleRequirement(row: DbRow): ScheduleRequirement {
  return {
    id: String(row.id),
    scheduleShiftId: String(row.schedule_shift_id),
    positionId: String(row.position_id),
    requiredCount: Number(row.required_count),
  };
}

function toAssignment(row: DbRow): Assignment {
  const source = row.source === "ai" || row.source === "swap" ? row.source : "manual";
  return {
    id: String(row.id),
    scheduleShiftId: String(row.schedule_shift_id),
    employeeId: String(row.employee_id),
    positionId: String(row.position_id),
    isShiftLead: row.is_shift_lead === true,
    source,
  };
}

/** An empty schedule older than this was left by a failed create (not one
 * being filled right now) — "create" may fill it. */
const STALE_EMPTY_MS = 2 * 60_000;

const EMPTY_BUNDLE: ScheduleBundle = { schedule: null, shifts: [], requirements: [], assignments: [] };

/** The mandatory fields (§6) every insert carries. `visibility` defaults to 'org'. */
function ownership(ctx: Ctx, now: string) {
  return { owner_id: ctx.userId, org_id: ctx.orgId, created_at: now, updated_at: now };
}

export function createShiftsLogic({
  db,
  emit: _emit,
  getRls,
  installShiftsFor,
}: {
  db: CortexDb;
  emit: Emit;
  /** The per-user RLS client factory — server-side only (throws on the client). */
  getRls: () => Promise<SupabaseClient>;
  /** Puts the tool on the added employees' home screen, or takes it off on
   *  "left" (service client — install-logic.ts). Server-side only; a throwing
   *  stub on the client. */
  installShiftsFor: (userIds: string[], ctx: Ctx, action?: "install" | "uninstall") => Promise<void>;
}): ShiftsLogic {
  // --- stage-2 helpers (the acting EMPLOYEE's own rows) -------------------
  /** The acting user's ACTIVE shift_employees row, or a thrown "notInTool" — an
   * employee marked "left" (stage 3) is no longer in the tool. */
  async function myEmployeeRow(ctx: Ctx): Promise<{ id: string }> {
    const [me] = await db.select(EMPLOYEES_TABLE, { org_id: ctx.orgId, user_id: ctx.userId });
    if (!me || me.left_at != null) throw new Error("shifts: notInTool");
    return { id: String(me.id) };
  }

  async function weekSettings(weekStart: string, employeeId: string, ctx: Ctx) {
    const [week] = await db.select(WEEKS_TABLE, { org_id: ctx.orgId, week_start: weekStart });
    const [reopen] = await db.select(REOPENS_TABLE, {
      org_id: ctx.orgId,
      employee_id: employeeId,
      week_start: weekStart,
    });
    return { week: week ? toWeek(week) : null, reopen: reopen ? toReopen(reopen) : null };
  }

  /** THE deadline check (the server action is the only write path). */
  async function assertOpen(weekStart: string, employeeId: string, ctx: Ctx) {
    const { week, reopen } = await weekSettings(weekStart, employeeId, ctx);
    if (!isWeekOpenFor(new Date(), weekStart, week, reopen)) throw new Error("shifts: weekClosed");
  }

  async function mySubmission(weekStart: string, employeeId: string, ctx: Ctx) {
    const [row] = await db.select(SUBMISSIONS_TABLE, {
      org_id: ctx.orgId,
      employee_id: employeeId,
      week_start: weekStart,
    });
    return row ? toSubmission(row) : null;
  }

  /** The employee's submission row for the week, created on first use. BORN
   * private, owned by the employee (stamped explicitly — the DB default is the
   * fail-safe half, as on time_entries). */
  async function ensureSubmission(weekStart: string, employeeId: string, ctx: Ctx) {
    const existing = await mySubmission(weekStart, employeeId, ctx);
    if (existing) return existing;
    const id = safeRandomUUID();
    const now = new Date().toISOString();
    try {
      await db.insert(SUBMISSIONS_TABLE, {
        id,
        ...ownership(ctx, now),
        visibility: "private",
        employee_id: employeeId,
        week_start: weekStart,
      });
    } catch (err) {
      // Two first taps at once (two shifts marked quickly): both saw no row and
      // the second insert hit unique (employee_id, week_start). Use the winner's.
      const raced = await mySubmission(weekStart, employeeId, ctx);
      if (raced) return raced;
      throw err;
    }
    return {
      id,
      employeeId,
      weekStart,
      minShifts: null,
      maxShifts: null,
      doubleShift: null,
      note: "",
      answers: {},
      submittedAt: null,
      updatedAt: now,
    } satisfies Submission;
  }

  // --- stage-3 helpers (the weekly schedule) -------------------------------
  /** A week's schedule + its rows. RLS decides what comes back: a DRAFT is
   * invisible to a reader without shifts.manage, so they get EMPTY_BUNDLE. */
  async function loadSchedule(weekStart: string, ctx: Ctx): Promise<ScheduleBundle> {
    const [row] = await db.select(SCHEDULES_TABLE, { org_id: ctx.orgId, week_start: weekStart });
    if (!row) return EMPTY_BUNDLE;
    const scheduleId = String(row.id);
    const [shifts, requirements, assignments] = await Promise.all([
      db.select(SCHEDULE_SHIFTS_TABLE, { org_id: ctx.orgId, schedule_id: scheduleId }),
      db.select(SCHEDULE_REQUIREMENTS_TABLE, { org_id: ctx.orgId, schedule_id: scheduleId }),
      db.select(ASSIGNMENTS_TABLE, { org_id: ctx.orgId, schedule_id: scheduleId }),
    ]);
    return {
      schedule: toSchedule(row),
      shifts: shifts.map(toScheduleShift),
      requirements: requirements.map(toScheduleRequirement),
      assignments: assignments.map(toAssignment),
    };
  }

  /** A dated shift of the ACTIVE org (ids come from the caller), or "denied". */
  async function scheduleShiftRow(id: string, ctx: Ctx): Promise<DbRow> {
    const [row] = await db.select(SCHEDULE_SHIFTS_TABLE, { id, org_id: ctx.orgId });
    if (!row) throw new Error("shifts: denied");
    return row;
  }

  /** Bumps a dated shift's updated_at = "changed this week" (isChangedThisWeek).
   * Also THE write gate for the shift's requirement edits: `update` returns
   * only rows RLS let it change, so a caller without shifts.manage stops here,
   * before any other write. */
  async function touchScheduleShift(id: string, ctx: Ctx) {
    const rows = await db.update(
      SCHEDULE_SHIFTS_TABLE,
      { id, org_id: ctx.orgId },
      { updated_at: new Date().toISOString() },
    );
    if (rows.length === 0) throw new Error("shifts: denied");
  }

  /** The rules an assignment must keep, checked in CODE (plan §2ד: not in the
   * DB, so taking a position away later doesn't delete old assignments):
   * the employee is in this org's tool, has not left, and holds the position. */
  async function assertAssignable(employeeId: string, positionId: string, ctx: Ctx) {
    const [employee] = await db.select(EMPLOYEES_TABLE, { id: employeeId, org_id: ctx.orgId });
    if (!employee) throw new Error("shifts: denied");
    if (employee.left_at != null) throw new Error("shifts: employeeLeft");
    const [link] = await db.select(EMPLOYEE_POSITIONS_TABLE, {
      org_id: ctx.orgId,
      employee_id: employeeId,
      position_id: positionId,
    });
    if (!link) throw new Error("shifts: noSuchPosition");
  }

  return {
    // --- access -------------------------------------------------------------
    async myAccess(_input, ctx) {
      // What the screens OFFER, never what the DB allows (RLS decides that).
      // shift_employees is readable by every org member, so this read works for
      // a plain employee too.
      // An employee marked "left" (stage 3) is not in the tool any more.
      const rows = await db.select(EMPLOYEES_TABLE, { org_id: ctx.orgId, user_id: ctx.userId });
      return { isAdmin: ctx.isAdmin, isEmployee: rows.some((r) => r.left_at == null) };
    },

    // --- the employee's week (stage 2) --------------------------------------
    async openWeeks(_input, ctx) {
      // The SAME rule assertOpen enforces, run forward from this week: the
      // manager's week rows, else the default; plus the acting user's own
      // reopens when they are in the tool (a manager who is not has none).
      const weeks = (await db.select(WEEKS_TABLE, { org_id: ctx.orgId })).map(toWeek);
      const [me] = await db.select(EMPLOYEES_TABLE, { org_id: ctx.orgId, user_id: ctx.userId });
      const reopens = me
        ? (await db.select(REOPENS_TABLE, { org_id: ctx.orgId, employee_id: String(me.id) })).map(toReopen)
        : [];
      return { weeks: openWeeks(new Date(), weeks, reopens) };
    },

    async myWeek(input, ctx) {
      // RLS already narrows submissions/marks to the OWNER (private rows); the
      // employee_id / owner filters are context, not security.
      const me = await myEmployeeRow(ctx);
      const { week, reopen } = await weekSettings(input.weekStart, me.id, ctx);
      const submission = await mySubmission(input.weekStart, me.id, ctx);
      const marks = submission
        ? (await db.select(MARKS_TABLE, { submission_id: submission.id })).map(toMark)
        : [];
      return { week, reopen, submission, marks };
    },

    async setMark(input, ctx) {
      // One tap = one call: "can" deletes the row, else update-or-insert. The
      // submission's updated_at is bumped too, so "changed since submitting" is
      // one comparison for the screen.
      const me = await myEmployeeRow(ctx);
      await assertOpen(input.weekStart, me.id, ctx);
      const submission = await ensureSubmission(input.weekStart, me.id, ctx);
      const now = new Date().toISOString();
      const [existing] = await db.select(MARKS_TABLE, {
        submission_id: submission.id,
        template_id: input.templateId,
      });
      let mark: AvailabilityMark | null = null;
      if (input.mark === "can") {
        if (existing) await db.delete(MARKS_TABLE, { id: String(existing.id) });
      } else if (existing) {
        await db.update(MARKS_TABLE, { id: String(existing.id) }, { mark: input.mark, updated_at: now });
        mark = { ...toMark(existing), mark: input.mark };
      } else {
        const id = safeRandomUUID();
        await db.insert(MARKS_TABLE, {
          id,
          ...ownership(ctx, now),
          visibility: "private",
          submission_id: submission.id,
          template_id: input.templateId,
          mark: input.mark,
        });
        mark = { id, submissionId: submission.id, templateId: input.templateId, mark: input.mark };
      }
      await db.update(SUBMISSIONS_TABLE, { id: submission.id }, { updated_at: now });
      return { submissionId: submission.id, mark, updatedAt: now };
    },

    async setAnswers(input, ctx) {
      // The built-in questions (part 4): each change saves at once. Only the
      // fields present in the input are written; updated_at is bumped so
      // "changed since submitting" is one comparison for the screen.
      const me = await myEmployeeRow(ctx);
      await assertOpen(input.weekStart, me.id, ctx);
      const submission = await ensureSubmission(input.weekStart, me.id, ctx);
      const now = new Date().toISOString();
      const patch: DbRow = { updated_at: now };
      if (input.minShifts !== undefined) patch.min_shifts = input.minShifts;
      if (input.maxShifts !== undefined) patch.max_shifts = input.maxShifts;
      if (input.doubleShift !== undefined) patch.double_shift = input.doubleShift;
      if (input.note !== undefined) patch.note = input.note;
      await db.update(SUBMISSIONS_TABLE, { id: submission.id }, patch);
      return { submissionId: submission.id, updatedAt: now };
    },

    async submitWeek(input, ctx) {
      // "Submit" / "Update": stamps submitted_at (and updated_at, the same
      // instant, so the submission reads as not-changed-since).
      const me = await myEmployeeRow(ctx);
      await assertOpen(input.weekStart, me.id, ctx);
      const submission = await ensureSubmission(input.weekStart, me.id, ctx);
      const now = new Date().toISOString();
      await db.update(SUBMISSIONS_TABLE, { id: submission.id }, { submitted_at: now, updated_at: now });
      return { submissionId: submission.id, submittedAt: now };
    },

    async weekOverview(input, ctx) {
      // The manager's table (stage 2, part 5). No admin check here: RLS decides
      // — an org admin reads every employee's private submission (the admin
      // branch of auth_user_can_read), anyone else only their own.
      const [week] = await db.select(WEEKS_TABLE, { org_id: ctx.orgId, week_start: input.weekStart });
      const submissions = (
        await db.select(SUBMISSIONS_TABLE, { org_id: ctx.orgId, week_start: input.weekStart })
      ).map(toSubmission);
      // Marks have no week column: one read per submission (bounded by the
      // number of employees), not one scan of every week's marks.
      const marks = (
        await Promise.all(
          submissions.map((sub) => db.select(MARKS_TABLE, { submission_id: sub.id })),
        )
      ).flatMap((rows) => rows.map(toMark));
      const reopens = (
        await db.select(REOPENS_TABLE, { org_id: ctx.orgId, week_start: input.weekStart })
      ).map(toReopen);
      return { week: week ? toWeek(week) : null, submissions, marks, reopens };
    },

    // --- the manager's week settings (stage 2, part 6) -----------------------
    // Writes need `shifts.manage` (RLS) — a non-manager's call is denied there.
    async setWeekDeadline(input, ctx) {
      const now = new Date().toISOString();
      const [existing] = await db.select(WEEKS_TABLE, { org_id: ctx.orgId, week_start: input.weekStart });
      if (existing) {
        const id = String(existing.id);
        await db.update(WEEKS_TABLE, { id }, { deadline_at: input.deadlineAt, updated_at: now });
        return { id, weekStart: input.weekStart, deadlineAt: input.deadlineAt };
      }
      const id = safeRandomUUID();
      await db.insert(WEEKS_TABLE, {
        id,
        ...ownership(ctx, now),
        week_start: input.weekStart,
        deadline_at: input.deadlineAt,
      });
      return { id, weekStart: input.weekStart, deadlineAt: input.deadlineAt };
    },

    async reopenEmployee(input, ctx) {
      if (!(new Date(input.until) > new Date())) throw new Error("shifts: reopenInPast");
      const now = new Date().toISOString();
      const [existing] = await db.select(REOPENS_TABLE, {
        org_id: ctx.orgId,
        employee_id: input.employeeId,
        week_start: input.weekStart,
      });
      if (existing) {
        const id = String(existing.id);
        await db.update(REOPENS_TABLE, { id }, { reopened_until: input.until, updated_at: now });
        return { id, employeeId: input.employeeId, weekStart: input.weekStart, reopenedUntil: input.until };
      }
      const id = safeRandomUUID();
      await db.insert(REOPENS_TABLE, {
        id,
        ...ownership(ctx, now),
        employee_id: input.employeeId,
        week_start: input.weekStart,
        reopened_until: input.until,
      });
      return { id, employeeId: input.employeeId, weekStart: input.weekStart, reopenedUntil: input.until };
    },

    // --- the manager's own questions (stage 2, part 7) -----------------------
    // Read by every member (employees answer them); writes need `shifts.manage`
    // (RLS). No delete — turning a question off keeps its answers readable.
    async listQuestions(_input, ctx) {
      const rows = await db.select(QUESTIONS_TABLE, { org_id: ctx.orgId });
      return rows.map(toQuestion).sort((a, b) => a.position - b.position);
    },

    async createQuestion(input, ctx) {
      const existing = await db.select(QUESTIONS_TABLE, { org_id: ctx.orgId });
      const position = existing.reduce((max, r) => Math.max(max, Number(r.position ?? 0) + 1), 0);
      const id = safeRandomUUID();
      await db.insert(QUESTIONS_TABLE, {
        id,
        ...ownership(ctx, new Date().toISOString()),
        label: input.label,
        kind: input.kind,
        position,
        is_active: true,
      });
      return { id, label: input.label, kind: input.kind, position, isActive: true };
    },

    async renameQuestion(input, _ctx) {
      await db.update(QUESTIONS_TABLE, { id: input.id }, { label: input.label, updated_at: new Date().toISOString() });
      return { id: input.id };
    },

    async setQuestionActive(input, _ctx) {
      await db.update(
        QUESTIONS_TABLE,
        { id: input.id },
        { is_active: input.isActive, updated_at: new Date().toISOString() },
      );
      return { id: input.id };
    },

    async reorderQuestions(input, _ctx) {
      // As reorderPositions: each row gets its index; not atomic, and a partial
      // order is simply rewritten by the next reorder.
      const now = new Date().toISOString();
      for (const [index, id] of input.ids.entries()) {
        await db.update(QUESTIONS_TABLE, { id }, { position: index, updated_at: now });
      }
      return { count: input.ids.length };
    },

    async setQuestionAnswer(input, ctx) {
      // The employee's own submission, like the built-in answers: refused after
      // the deadline. The question must be one of this org's ACTIVE questions,
      // and the value must fit its kind.
      const me = await myEmployeeRow(ctx);
      await assertOpen(input.weekStart, me.id, ctx);
      const [row] = await db.select(QUESTIONS_TABLE, { id: input.questionId, org_id: ctx.orgId });
      if (!row) throw new Error("shifts: questionNotFound");
      const question = toQuestion(row);
      if (!question.isActive) throw new Error("shifts: questionOff");
      const v = input.value;
      const fits =
        v === null ||
        (question.kind === "yes_no" && typeof v === "boolean") ||
        (question.kind === "number" && typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= ANSWER_NUMBER_MAX) ||
        (question.kind === "text" && typeof v === "string" && v.length <= ANSWER_TEXT_MAX);
      if (!fits) throw new Error("shifts: answerInvalid");

      const submission = await ensureSubmission(input.weekStart, me.id, ctx);
      // Read-modify-write of the answers map; the screen sends one save at a time.
      const fresh = (await mySubmission(input.weekStart, me.id, ctx)) ?? submission;
      const answers = { ...fresh.answers };
      if (v === null || v === "") delete answers[question.id];
      else answers[question.id] = v;
      const now = new Date().toISOString();
      await db.update(SUBMISSIONS_TABLE, { id: submission.id }, { answers, updated_at: now });
      return { submissionId: submission.id, updatedAt: now };
    },

    // --- positions ----------------------------------------------------------
    async listPositions(_input, ctx) {
      const rows = await db.select(POSITIONS_TABLE, { org_id: ctx.orgId });
      return rows.map(toPosition);
    },

    async createPosition(input, ctx) {
      const id = safeRandomUUID();
      await db.insert(POSITIONS_TABLE, {
        id,
        ...ownership(ctx, new Date().toISOString()),
        name: input.name,
        position: input.position,
      });
      return { id };
    },

    async renamePosition(input, _ctx) {
      await db.update(
        POSITIONS_TABLE,
        { id: input.id },
        { name: input.name, updated_at: new Date().toISOString() },
      );
      return { id: input.id };
    },

    async reorderPositions(input, _ctx) {
      // One server call; each row gets its index. Not atomic (CortexDb updates one
      // row at a time) — a partial order is simply rewritten by the next reorder.
      const now = new Date().toISOString();
      for (const [index, id] of input.ids.entries()) {
        await db.update(POSITIONS_TABLE, { id }, { position: index, updated_at: now });
      }
      return { count: input.ids.length };
    },

    async deletePosition(input, _ctx) {
      // Refused by the DB while a shift requirement still uses it (RESTRICT);
      // employee links cascade.
      await db.delete(POSITIONS_TABLE, { id: input.id });
      return { id: input.id };
    },

    // --- org members + employees in the tool --------------------------------
    async listOrgMembers(_input, ctx) {
      // MANAGER-ONLY, checked here on the server (the manager screens are the only
      // callers; a server action can still be called directly). Same call and same
      // per-user RLS client as the staff tool — never service.
      if (!ctx.isAdmin) throw new Error(ADMIN_ONLY_DENIED);
      const members = await listOrgMembersWithContacts(await getRls(), ctx.orgId);
      return members.map((m) => ({
        userId: m.userId,
        email: m.email,
        displayName: m.displayName,
        isAdmin: m.roles.some((r) => r.isAdmin),
      }));
    },

    async listEmployees(_input, ctx) {
      const rows = await db.select(EMPLOYEES_TABLE, { org_id: ctx.orgId });
      return rows.map(toEmployee);
    },

    async addEmployees(input, ctx) {
      // One server call for "add everyone". Not atomic: each row on its own, a
      // failure is recorded and the rest continue. The DB refuses a user who is
      // not a member of this org (composite FK to memberships) or already in.
      const result: AddEmployeesResult = { created: [], failed: [] };
      for (const userId of input.userIds) {
        const id = safeRandomUUID();
        try {
          await db.insert(EMPLOYEES_TABLE, {
            id,
            ...ownership(ctx, new Date().toISOString()),
            user_id: userId,
          });
          result.created.push({ id, userId, accessLevel: "employee", leftAt: null });
        } catch {
          result.failed.push(userId);
        }
      }
      // Only those REALLY added (the RLS insert succeeded) get the tool on their
      // home screen, in this org; no duplicate if they already have it (#51).
      await installShiftsFor(
        result.created.map((e) => e.userId),
        ctx,
      );
      return result;
    },

    async setAccessLevel(input, _ctx) {
      await db.update(
        EMPLOYEES_TABLE,
        { id: input.id },
        { access_level: input.accessLevel, updated_at: new Date().toISOString() },
      );
      return { id: input.id };
    },

    async setEmployeeLeft(input, ctx) {
      // Stage 3: "left" REPLACES deleting an employee (deleting would erase their
      // past schedules and submissions). The row stays; left_at marks it.
      //
      // The RLS update is the gate: `update` returns only the rows the DB really
      // changed, so a caller without shifts.manage changes nothing and gets
      // "denied" — and ONLY after a real change does the service client touch the
      // employee's home screen (the #51 rule, now both ways).
      // Already in the asked state → nothing to change (keeps the ORIGINAL
      // leave date; no side effects). Readable by every member, so this read
      // reveals nothing new.
      const [current] = await db.select(EMPLOYEES_TABLE, { id: input.id, org_id: ctx.orgId });
      if (!current) throw new Error("shifts: denied");
      if ((current.left_at != null) === input.left) return toEmployee(current);

      const now = new Date().toISOString();
      const [row] = await db.update(
        EMPLOYEES_TABLE,
        { id: input.id, org_id: ctx.orgId },
        { left_at: input.left ? now : null, updated_at: now },
      );
      if (!row) throw new Error("shifts: denied");
      const employee = toEmployee(row);

      if (input.left) {
        // A MANAGER who also works shifts and leaves the rota keeps the tool:
        // they still run it. Their admin role decides (manager-only read, the
        // same per-user client as the member list).
        // The "left" itself is already saved: a failing lookup must not turn
        // it into a reported failure. On doubt the tool STAYS (safe side).
        let isManager = true;
        try {
          const members = await listOrgMembersWithContacts(await getRls(), ctx.orgId);
          isManager = members.some(
            (m) => m.userId === employee.userId && m.roles.some((r) => r.isAdmin),
          );
        } catch (err) {
          console.error("[shifts] left: manager lookup failed; tool kept", err);
        }
        if (!isManager) await installShiftsFor([employee.userId], ctx, "uninstall");
      } else {
        await installShiftsFor([employee.userId], ctx, "install");
      }
      return employee;
    },

    // --- employee ↔ position links ------------------------------------------
    async listEmployeePositions(_input, ctx) {
      const rows = await db.select(EMPLOYEE_POSITIONS_TABLE, { org_id: ctx.orgId });
      return rows.map(toEmployeePosition);
    },

    async listMyPositions(_input, ctx) {
      // The ACTING user's positions in the active org — what the profile screen
      // shows ("the tool manages, the profile shows"). Not in the tool, or in it
      // with no positions → []. In display order, ties by name.
      const [me] = await db.select(EMPLOYEES_TABLE, { org_id: ctx.orgId, user_id: ctx.userId });
      if (!me || me.left_at != null) return [];
      const links = await db.select(EMPLOYEE_POSITIONS_TABLE, {
        org_id: ctx.orgId,
        employee_id: String(me.id),
      });
      if (links.length === 0) return [];
      const mine = new Set(links.map((l) => String(l.position_id)));
      const rows = await db.select(POSITIONS_TABLE, { org_id: ctx.orgId });
      return rows
        .map(toPosition)
        .filter((p) => mine.has(p.id))
        .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
    },

    async assignPosition(input, ctx) {
      const id = safeRandomUUID();
      await db.insert(EMPLOYEE_POSITIONS_TABLE, {
        id,
        ...ownership(ctx, new Date().toISOString()),
        employee_id: input.employeeId,
        position_id: input.positionId,
      });
      return { id };
    },

    async unassignPosition(input, _ctx) {
      await db.delete(EMPLOYEE_POSITIONS_TABLE, { id: input.id });
      return { id: input.id };
    },

    // --- weekly shift templates ---------------------------------------------
    async listTemplates(_input, ctx) {
      const rows = await db.select(TEMPLATES_TABLE, { org_id: ctx.orgId });
      return rows.map(toTemplate);
    },

    async createTemplate(input, ctx) {
      const id = safeRandomUUID();
      await db.insert(TEMPLATES_TABLE, {
        id,
        ...ownership(ctx, new Date().toISOString()),
        weekday: input.weekday,
        name: input.name,
        start_time: input.startTime,
        end_time: input.endTime,
      });
      return { id };
    },

    async updateTemplate(input, _ctx) {
      await db.update(
        TEMPLATES_TABLE,
        { id: input.id },
        {
          name: input.name,
          start_time: input.startTime,
          end_time: input.endTime,
          updated_at: new Date().toISOString(),
        },
      );
      return { id: input.id };
    },

    async deleteTemplate(input, _ctx) {
      // Its requirements cascade (shift_requirements_template_fk).
      await db.delete(TEMPLATES_TABLE, { id: input.id });
      return { id: input.id };
    },

    async copyDayToAll(input, ctx) {
      // "Copy day X to all days" = REPLACE: every other day ends up with exactly
      // day X's shifts — names, hours AND requirements (how many of each
      // position). One server call.
      //
      // Order matters: the other days' shifts are DELETED FIRST (their
      // requirements cascade), then the copies are inserted — inserting first
      // would collide with same-named shifts on the unique (org, weekday, name).
      //
      // NOT ATOMIC (CortexDb writes one row at a time): a failure part-way leaves
      // some days copied and others not. It throws, so the caller reports the
      // failure, and running the copy again converges to the intended state.
      const templates = (await db.select(TEMPLATES_TABLE, { org_id: ctx.orgId })).map(toTemplate);
      const requirements = (await db.select(REQUIREMENTS_TABLE, { org_id: ctx.orgId })).map(
        toRequirement,
      );
      const source = templates.filter((t) => t.weekday === input.weekday);
      const others = templates.filter((t) => t.weekday !== input.weekday);

      const result: CopyDayResult = { deleted: 0, created: 0, requirementsCopied: 0 };

      for (const t of others) {
        await db.delete(TEMPLATES_TABLE, { id: t.id });
        result.deleted += 1;
      }

      for (let day = 0; day <= 6; day += 1) {
        if (day === input.weekday) continue;
        for (const t of source) {
          const id = safeRandomUUID();
          const now = new Date().toISOString();
          await db.insert(TEMPLATES_TABLE, {
            id,
            ...ownership(ctx, now),
            weekday: day,
            name: t.name,
            start_time: t.startTime,
            end_time: t.endTime,
          });
          result.created += 1;
          for (const r of requirements.filter((req) => req.templateId === t.id)) {
            await db.insert(REQUIREMENTS_TABLE, {
              id: safeRandomUUID(),
              ...ownership(ctx, now),
              template_id: id,
              position_id: r.positionId,
              required_count: r.requiredCount,
            });
            result.requirementsCopied += 1;
          }
        }
      }
      return result;
    },

    // --- staffing requirements ----------------------------------------------
    async listRequirements(_input, ctx) {
      const rows = await db.select(REQUIREMENTS_TABLE, { org_id: ctx.orgId });
      return rows.map(toRequirement);
    },

    async setRequirement(input, ctx) {
      // One call per (shift, position): 0 removes the row ("not needed" has no
      // row), any other count updates the existing row or creates it. The pair
      // is unique in the DB (shift_requirements_template_position_key).
      const [existing] = await db.select(REQUIREMENTS_TABLE, {
        template_id: input.templateId,
        position_id: input.positionId,
      });
      if (input.count === 0) {
        if (existing) await db.delete(REQUIREMENTS_TABLE, { id: String(existing.id) });
        return { id: null };
      }
      if (existing) {
        await db.update(
          REQUIREMENTS_TABLE,
          { id: String(existing.id) },
          { required_count: input.count, updated_at: new Date().toISOString() },
        );
        return { id: String(existing.id) };
      }
      const id = safeRandomUUID();
      await db.insert(REQUIREMENTS_TABLE, {
        id,
        ...ownership(ctx, new Date().toISOString()),
        template_id: input.templateId,
        position_id: input.positionId,
        required_count: input.count,
      });
      return { id };
    },

    // --- the weekly schedule (stage 3) ---------------------------------------
    async getSchedule(input, ctx) {
      return loadSchedule(input.weekStart, ctx);
    },

    async positionsInSchedules(_input, ctx) {
      // Positions some schedule still uses (a requirement or an assignment) —
      // the DB refuses to delete them (RESTRICT), so the positions screen
      // explains instead (decision 7). A manager reads drafts too.
      //
      // One existence check per position (a handful), counted in the DB — never
      // a load of every schedule row (that would hit the API's row cap after a
      // few weeks and silently drop positions from the answer).
      const rls = await getRls();
      const positions = await db.select(POSITIONS_TABLE, { org_id: ctx.orgId });
      const used = async (table: string, positionId: string) => {
        const { count, error } = await rls
          .from(table)
          .select("id", { count: "exact", head: true })
          .eq("org_id", ctx.orgId)
          .eq("position_id", positionId);
        if (error) throw new Error(error.message);
        return (count ?? 0) > 0;
      };
      const flags = await Promise.all(
        positions.map(async (p) => {
          const id = String(p.id);
          const inUse =
            (await used(SCHEDULE_REQUIREMENTS_TABLE, id)) || (await used(ASSIGNMENTS_TABLE, id));
          return inUse ? id : null;
        }),
      );
      return { positionIds: flags.filter((id): id is string => id !== null) };
    },

    async updateScheduleShift(input, ctx) {
      // This week only: the regular shift (template) is never touched.
      const rows = await db.update(
        SCHEDULE_SHIFTS_TABLE,
        { id: input.id, org_id: ctx.orgId },
        {
          name: input.name,
          start_time: input.startTime,
          end_time: input.endTime,
          updated_at: new Date().toISOString(),
        },
      );
      const [row] = rows;
      if (!row) throw new Error("shifts: denied");
      return loadSchedule(isoDay(row.week_start), ctx);
    },

    async setScheduleRequirement(input, ctx) {
      // One call per (dated shift, position), like the regular shifts'
      // setRequirement: 0 removes the row, else update-or-insert.
      const shift = await scheduleShiftRow(input.scheduleShiftId, ctx);
      const match = {
        org_id: ctx.orgId,
        schedule_shift_id: input.scheduleShiftId,
        position_id: input.positionId,
      };
      // Asked for what is already there → no write (and no "changed" mark).
      const [current] = await db.select(SCHEDULE_REQUIREMENTS_TABLE, match);
      if ((current ? Number(current.required_count) : 0) === input.count) {
        return loadSchedule(isoDay(shift.week_start), ctx);
      }
      await touchScheduleShift(input.scheduleShiftId, ctx);
      const now = new Date().toISOString();
      const updateExisting = async (id: string) =>
        db.update(
          SCHEDULE_REQUIREMENTS_TABLE,
          { id, org_id: ctx.orgId },
          { required_count: input.count, updated_at: now },
        );
      try {
        const [existing] = await db.select(SCHEDULE_REQUIREMENTS_TABLE, match);
        if (input.count === 0) {
          if (existing) await db.delete(SCHEDULE_REQUIREMENTS_TABLE, { id: String(existing.id), org_id: ctx.orgId });
        } else if (existing) {
          await updateExisting(String(existing.id));
        } else {
          try {
            await db.insert(SCHEDULE_REQUIREMENTS_TABLE, {
              id: safeRandomUUID(),
              ...ownership(ctx, now),
              schedule_id: String(shift.schedule_id),
              schedule_shift_id: input.scheduleShiftId,
              position_id: input.positionId,
              required_count: input.count,
            });
          } catch (err) {
            // Another device inserted the same (shift, position) a moment ago
            // (unique) → update that row instead.
            const [raced] = await db.select(SCHEDULE_REQUIREMENTS_TABLE, match);
            if (!raced) throw err;
            await updateExisting(String(raced.id));
          }
        }
      } catch (err) {
        // Nothing changed → the shift must not stay marked "changed".
        await db
          .update(SCHEDULE_SHIFTS_TABLE, { id: input.scheduleShiftId, org_id: ctx.orgId }, { updated_at: shift.updated_at })
          .catch(() => undefined);
        throw err;
      }
      return loadSchedule(isoDay(shift.week_start), ctx);
    },

    async deleteScheduleShift(input, ctx) {
      // This week only. Its requirements and assignments cascade (the screen
      // warns how many assignments go). A delete RLS refuses removes nothing
      // and raises nothing, so the row is read back: still there = denied.
      const shift = await scheduleShiftRow(input.id, ctx);
      await db.delete(SCHEDULE_SHIFTS_TABLE, { id: input.id, org_id: ctx.orgId });
      const [still] = await db.select(SCHEDULE_SHIFTS_TABLE, { id: input.id, org_id: ctx.orgId });
      if (still) throw new Error("shifts: denied");
      // Marks the schedule as edited — an emptied schedule may be refilled
      // from the regular shifts at once (createSchedule). The shift is already
      // gone: a failure here must not report the delete as failed.
      await db
        .update(
          SCHEDULES_TABLE,
          { id: String(shift.schedule_id), org_id: ctx.orgId },
          { updated_at: new Date().toISOString() },
        )
        .catch((err: unknown) => console.error("[shifts] schedule touch after delete failed", err));
      return loadSchedule(isoDay(shift.week_start), ctx);
    },

    async addOneOffShift(input, ctx) {
      // A shift that exists only this week (no regular shift). Its created_at
      // is later than the schedule's, which is what marks it "one-off".
      const [schedule] = await db.select(SCHEDULES_TABLE, { id: input.scheduleId, org_id: ctx.orgId });
      if (!schedule) throw new Error("shifts: denied");
      const weekStart = isoDay(schedule.week_start);
      if (!isInWeek(input.date, weekStart)) throw new Error("shifts: dateOutsideWeek");
      const createdId = safeRandomUUID();
      await db.insert(SCHEDULE_SHIFTS_TABLE, {
        id: createdId,
        ...ownership(ctx, new Date().toISOString()),
        schedule_id: input.scheduleId,
        week_start: weekStart,
        shift_date: input.date,
        template_id: null,
        name: input.name,
        start_time: input.startTime,
        end_time: input.endTime,
      });
      return { ...(await loadSchedule(weekStart, ctx)), createdId };
    },

    async assign(input, ctx) {
      // One employee = one position per dated shift (unique in the DB). Asking
      // again for the same pair is a no-op (a double tap); a different
      // position for someone already on the shift is "change position".
      const shift = await scheduleShiftRow(input.scheduleShiftId, ctx);
      const weekStart = isoDay(shift.week_start);
      await assertAssignable(input.employeeId, input.positionId, ctx);
      const [already] = await db.select(ASSIGNMENTS_TABLE, {
        org_id: ctx.orgId,
        schedule_shift_id: input.scheduleShiftId,
        employee_id: input.employeeId,
      });
      if (already) {
        if (String(already.position_id) === input.positionId) return loadSchedule(weekStart, ctx);
        throw new Error("shifts: alreadyOnShift");
      }
      const now = new Date().toISOString();
      try {
        await db.insert(ASSIGNMENTS_TABLE, {
          id: safeRandomUUID(),
          ...ownership(ctx, now),
          schedule_id: String(shift.schedule_id),
          schedule_shift_id: input.scheduleShiftId,
          employee_id: input.employeeId,
          position_id: input.positionId,
          // RLS pins assigned_by to the caller; stamped explicitly too.
          assigned_by: ctx.userId,
          assigned_at: now,
          source: "manual",
        });
      } catch (err) {
        // Another device assigned the same person a moment ago (unique).
        const [raced] = await db.select(ASSIGNMENTS_TABLE, {
          org_id: ctx.orgId,
          schedule_shift_id: input.scheduleShiftId,
          employee_id: input.employeeId,
        });
        if (!raced) throw err;
        // The other device put them in a different position — say so.
        if (String(raced.position_id) !== input.positionId) throw new Error("shifts: alreadyOnShift");
      }
      return loadSchedule(weekStart, ctx);
    },

    async unassign(input, ctx) {
      // A delete RLS refuses is silent — read back: still there = denied.
      const [row] = await db.select(ASSIGNMENTS_TABLE, { id: input.id, org_id: ctx.orgId });
      if (!row) throw new Error("shifts: denied");
      const [shift] = await db.select(SCHEDULE_SHIFTS_TABLE, {
        id: String(row.schedule_shift_id),
        org_id: ctx.orgId,
      });
      await db.delete(ASSIGNMENTS_TABLE, { id: input.id, org_id: ctx.orgId });
      const [still] = await db.select(ASSIGNMENTS_TABLE, { id: input.id, org_id: ctx.orgId });
      if (still) throw new Error("shifts: denied");
      if (!shift) throw new Error("shifts: denied");
      return loadSchedule(isoDay(shift.week_start), ctx);
    },

    async changeAssignmentPosition(input, ctx) {
      const [row] = await db.select(ASSIGNMENTS_TABLE, { id: input.id, org_id: ctx.orgId });
      if (!row) throw new Error("shifts: denied");
      await assertAssignable(String(row.employee_id), input.positionId, ctx);
      const [updated] = await db.update(
        ASSIGNMENTS_TABLE,
        { id: input.id, org_id: ctx.orgId },
        { position_id: input.positionId, updated_at: new Date().toISOString() },
      );
      if (!updated) throw new Error("shifts: denied");
      const [shift] = await db.select(SCHEDULE_SHIFTS_TABLE, {
        id: String(updated.schedule_shift_id),
        org_id: ctx.orgId,
      });
      if (!shift) throw new Error("shifts: denied");
      return loadSchedule(isoDay(shift.week_start), ctx);
    },

    async mySchedule(input, ctx) {
      // Runs as the employee (RLS: a draft is unreadable to them anyway); the
      // status check below also keeps a DRAFT away from a manager who opens
      // their own "My schedule". Names: ONLY users(id, display_name) through
      // the caller's own RLS client (a co-member may read just that) — never
      // the manager's member list, never the service key, never an email.
      const me = await myEmployeeRow(ctx);
      const empty: MySchedule = {
        weekStart: input.weekStart,
        published: false,
        meId: me.id,
        shifts: [],
        assignments: [],
        positions: [],
        people: [],
      };
      const [row] = await db.select(SCHEDULES_TABLE, { org_id: ctx.orgId, week_start: input.weekStart });
      if (!row || row.status !== "published") return empty;
      const scheduleId = String(row.id);
      const shifts = (await db.select(SCHEDULE_SHIFTS_TABLE, { org_id: ctx.orgId, schedule_id: scheduleId })).map(
        (r) => ({
          id: String(r.id),
          date: isoDay(r.shift_date),
          name: String(r.name),
          startTime: hhmm(r.start_time),
          endTime: hhmm(r.end_time),
        }),
      );
      const assignments = (await db.select(ASSIGNMENTS_TABLE, { org_id: ctx.orgId, schedule_id: scheduleId })).map(
        (r) => ({
          shiftId: String(r.schedule_shift_id),
          employeeId: String(r.employee_id),
          positionId: String(r.position_id),
        }),
      );
      const positions = (await db.select(POSITIONS_TABLE, { org_id: ctx.orgId })).map(toPosition);

      const employeeIds = [...new Set(assignments.map((a) => a.employeeId))];
      const employees = (await db.select(EMPLOYEES_TABLE, { org_id: ctx.orgId })).filter((e) =>
        employeeIds.includes(String(e.id)),
      );
      const userOf = new Map(employees.map((e) => [String(e.id), String(e.user_id)]));
      const userIds = [...new Set(userOf.values())];
      // "Former" = no longer an ACTIVE member of THIS business — the manager's
      // rule (the memberships policy hides soft-deleted rows). Not "the users
      // row is unreadable": that row stays readable while the two still share
      // any other org (a family list). Names are read for active members only.
      const names = new Map<string, string | null>();
      if (userIds.length > 0) {
        const rls = await getRls();
        const mem = await rls
          .from("memberships")
          .select("user_id")
          .eq("organization_id", ctx.orgId)
          .in("user_id", userIds);
        if (mem.error) throw new Error(`shifts.my_schedule (memberships): ${mem.error.message}`);
        const active = [...new Set(((mem.data ?? []) as Array<{ user_id: string }>).map((m) => m.user_id))];
        if (active.length > 0) {
          const res = await rls.from("users").select("id, display_name").in("id", active);
          if (res.error) throw new Error(`shifts.my_schedule (users): ${res.error.message}`);
          for (const u of (res.data ?? []) as Array<{ id: string; display_name: string | null }>)
            names.set(u.id, u.display_name);
        }
      }
      const people: MySchedulePerson[] = employeeIds.map((id) => {
        const userId = userOf.get(id);
        const member = userId !== undefined && names.has(userId);
        return { employeeId: id, name: member ? (names.get(userId) ?? null) : null, former: !member };
      });
      return { ...empty, published: true, shifts, assignments, positions, people };
    },

    async publishSchedule(input, ctx) {
      // "Publish to employees": draft → published. From then on RLS lets the
      // org's employees read the schedule; later changes show to them at once
      // (no "back to draft" in the pilot, decision 9). Publishing again is a
      // no-op. The update matches status = draft, so two managers publishing
      // together stamp first_published_at once; the RLS update is the gate
      // (shifts.manage) — no row back means denied, unless the other one won.
      const [row] = await db.select(SCHEDULES_TABLE, { org_id: ctx.orgId, week_start: input.weekStart });
      if (!row) throw new Error("shifts: denied");
      if (row.status !== "published") {
        // An empty week is not published (the screen hides the button too):
        // employees would only see "no shifts".
        const shifts = await db.select(SCHEDULE_SHIFTS_TABLE, { org_id: ctx.orgId, schedule_id: String(row.id) });
        if (shifts.length === 0) throw new Error("shifts: emptySchedule");
        const now = new Date().toISOString();
        const [updated] = await db.update(
          SCHEDULES_TABLE,
          { id: String(row.id), org_id: ctx.orgId, status: "draft" },
          {
            status: "published",
            first_published_at: row.first_published_at ?? now,
            last_published_at: now,
            updated_at: now,
          },
        );
        if (!updated) {
          const [again] = await db.select(SCHEDULES_TABLE, { id: String(row.id), org_id: ctx.orgId });
          if (again?.status !== "published") throw new Error("shifts: denied");
        }
      }
      return loadSchedule(input.weekStart, ctx);
    },

    async createSchedule(input, ctx) {
      // "Create the schedule from the regular shifts": a DRAFT for the week,
      // one dated shift per template, each template's requirements copied. A
      // COPY — later changes to the regular shifts don't touch it (decision 8).
      //
      // No regular shifts → refused ("noTemplates"): an empty schedule would
      // only hide the "create" button. A schedule that exists but has NO shifts
      // is filled now — but only when it is older than STALE_EMPTY_MS: a
      // younger one is most likely being filled by a concurrent call right now
      // (filling it too would copy every shift twice), so it is returned and
      // the screen refetches.
      //
      // The schedule row goes first (RLS: shifts.manage, so a non-manager is
      // stopped here). A double tap hits unique (org_id, week_start) → the
      // existing schedule is returned (the screen refetches it, since the other
      // call may still be filling it). Shifts and requirements go in as two
      // batch inserts through the same per-user RLS client; on a failure the
      // rows this call added are removed.
      const existing = await loadSchedule(input.weekStart, ctx);
      if (existing.schedule) {
        const age = Date.now() - Date.parse(existing.schedule.createdAt);
        // Emptied by the manager (a shift was deleted → updated_at moved) = a
        // deliberate "fill from the regular shifts", allowed at once.
        const emptied = Date.parse(existing.schedule.updatedAt) > Date.parse(existing.schedule.createdAt);
        if (existing.shifts.length > 0 || !(age > STALE_EMPTY_MS || emptied)) return existing;
      }

      const templates = (await db.select(TEMPLATES_TABLE, { org_id: ctx.orgId })).map(toTemplate);
      const templateRequirements = (await db.select(REQUIREMENTS_TABLE, { org_id: ctx.orgId })).map(
        toRequirement,
      );
      const plan = planFromTemplates(input.weekStart, templates, templateRequirements);
      if (plan.length === 0) throw new Error("shifts: noTemplates");

      let scheduleId: string;
      // The copies carry the schedule's own created_at (isOneOff relies on it).
      let stamp: string;
      let createdHere = false;
      if (existing.schedule) {
        scheduleId = existing.schedule.id;
        stamp = existing.schedule.createdAt;
        // CLAIM the fill (compare-and-swap on updated_at): of two calls filling
        // the same empty schedule at once, only the one whose update still
        // matches the updated_at it read gets a row back; the other returns
        // the schedule as it is (the screen refetches) instead of copying
        // every shift a second time.
        const claimed = await db.update(
          SCHEDULES_TABLE,
          { id: scheduleId, org_id: ctx.orgId, updated_at: existing.schedule.updatedAt },
          { updated_at: new Date().toISOString() },
        );
        if (claimed.length === 0) return loadSchedule(input.weekStart, ctx);
      } else {
        scheduleId = safeRandomUUID();
        stamp = new Date().toISOString();
        try {
          await db.insert(SCHEDULES_TABLE, {
            id: scheduleId,
            ...ownership(ctx, stamp),
            week_start: input.weekStart,
            status: "draft",
          });
          createdHere = true;
        } catch (err) {
          const raced = await loadSchedule(input.weekStart, ctx);
          if (raced.schedule) return raced;
          throw err;
        }
      }

      const rls = await getRls();
      const shiftRows = plan.map((p) => ({
        id: safeRandomUUID(),
        ...ownership(ctx, stamp),
        schedule_id: scheduleId,
        week_start: input.weekStart,
        shift_date: p.date,
        template_id: p.templateId,
        name: p.name,
        start_time: p.startTime,
        end_time: p.endTime,
      }));
      const requirementRows = plan.flatMap((p, i) =>
        p.requirements.map((r) => ({
          id: safeRandomUUID(),
          ...ownership(ctx, stamp),
          schedule_id: scheduleId,
          schedule_shift_id: shiftRows[i]?.id ?? "",
          position_id: r.positionId,
          required_count: r.requiredCount,
        })),
      );
      let shiftsInserted = false;
      try {
        const shiftsRes = await rls.from(SCHEDULE_SHIFTS_TABLE).insert(shiftRows);
        if (shiftsRes.error) throw new Error(shiftsRes.error.message);
        shiftsInserted = true;
        if (requirementRows.length > 0) {
          const reqRes = await rls.from(SCHEDULE_REQUIREMENTS_TABLE).insert(requirementRows);
          if (reqRes.error) throw new Error(reqRes.error.message);
        }
      } catch (err) {
        // Best effort: a schedule this call created goes whole (its rows
        // cascade); into an existing one, only the shifts it added. If even
        // this fails, the next "create" fills the empty schedule.
        try {
          if (createdHere) await db.delete(SCHEDULES_TABLE, { id: scheduleId, org_id: ctx.orgId });
          else if (shiftsInserted) {
            await rls
              .from(SCHEDULE_SHIFTS_TABLE)
              .delete()
              .in("id", shiftRows.map((r) => r.id));
          }
        } catch (cleanupErr) {
          console.error("[shifts] createSchedule cleanup failed", cleanupErr);
        }
        throw err;
      }
      return loadSchedule(input.weekStart, ctx);
    },
  };
}
