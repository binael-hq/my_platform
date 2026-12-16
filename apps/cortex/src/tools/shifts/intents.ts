/**
 * Shifts — the AI API ("the connection file", Standard §4).
 *
 * Handlers delegate to `logic` and receive `ctx` from the shell. Every name is
 * `shifts.<action>`. Length caps mirror the table CHECK constraints.
 */
import { z } from "zod";
import { defineIntent } from "@platform/cortex-core";
import type { ShiftsLogic } from "./logic";
import { isRealIsoDay, weekdayOfIso } from "./schedule";

/** Mirrors shift_positions.name CHECK (1–100). */
export const POSITION_NAME_MAX = 100;
/** A sane cap on how many rows one batch call may carry. */
const BATCH_MAX = 500;

const position = z.object({ id: z.string(), name: z.string(), position: z.number() });
const accessLevel = z.enum(["employee", "shift_lead"]);
const employee = z.object({
  id: z.string(),
  userId: z.string(),
  accessLevel,
  leftAt: z.string().nullable(),
});
const orgMember = z.object({
  userId: z.string(),
  email: z.string(),
  displayName: z.string().nullable(),
  isAdmin: z.boolean(),
});
const employeePosition = z.object({
  id: z.string(),
  employeeId: z.string(),
  positionId: z.string(),
});
const positionName = z.string().trim().min(1).max(POSITION_NAME_MAX);
const id = z.object({ id: z.string() });

/** The "note to the manager" cap (the table allows 500; the product says one line). */
export const SUBMISSION_NOTE_MAX = 200;
/** Mirrors shift_submissions.min_shifts / max_shifts CHECK (0–99). */
export const SHIFTS_COUNT_MAX = 99;

/** The manager's questions (part 7): label ≤ 200 (shift_questions CHECK); a
 * number answer 0–999; a text answer is one line, ≤ 200. */
export const QUESTION_LABEL_MAX = 200;
export const ANSWER_NUMBER_MAX = 999;
export const ANSWER_TEXT_MAX = 200;

/** Mirrors shift_requirements.required_count CHECK (1–99; 0 = no row). */
export const REQUIRED_MAX = 99;

/** Mirrors shift_templates.name CHECK (1–50). */
export const SHIFT_NAME_MAX = 50;
const weekday = z.number().int().min(0).max(6);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const shiftName = z.string().trim().min(1).max(SHIFT_NAME_MAX);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const weekInput = z.object({ weekStart: isoDay });
/** A schedule's week must start on a Sunday (the table CHECKs it too). */
const scheduleWeekInput = z.object({
  weekStart: isoDay.refine((v) => isRealIsoDay(v) && weekdayOfIso(v) === 0, { message: "not a Sunday" }),
});
const schedule = z.object({
  id: z.string(),
  weekStart: z.string(),
  status: z.enum(["draft", "published"]),
  firstPublishedAt: z.string().nullable(),
  lastPublishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const scheduleShift = z.object({
  id: z.string(),
  scheduleId: z.string(),
  date: z.string(),
  templateId: z.string().nullable(),
  name: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const scheduleRequirement = z.object({
  id: z.string(),
  scheduleShiftId: z.string(),
  positionId: z.string(),
  requiredCount: z.number(),
});
const assignment = z.object({
  id: z.string(),
  scheduleShiftId: z.string(),
  employeeId: z.string(),
  positionId: z.string(),
  isShiftLead: z.boolean(),
  source: z.enum(["manual", "ai", "swap"]),
});
const scheduleBundle = z.object({
  schedule: schedule.nullable(),
  shifts: z.array(scheduleShift),
  requirements: z.array(scheduleRequirement),
  assignments: z.array(assignment),
});
/** An absolute instant ("2026-11-26T16:00:00.000Z"). */
const isoInstant = z.string().refine((v) => !Number.isNaN(Date.parse(v)), { message: "not a date-time" });
const shiftWeek = z.object({ id: z.string(), weekStart: z.string(), deadlineAt: z.string() });
const weekReopen = z.object({
  id: z.string(),
  employeeId: z.string(),
  weekStart: z.string(),
  reopenedUntil: z.string(),
});
const mark = z.enum(["cannot", "prefer"]);
const questionKind = z.enum(["yes_no", "number", "text"]);
const questionLabel = z.string().trim().min(1).max(QUESTION_LABEL_MAX);
const question = z.object({
  id: z.string(),
  label: z.string(),
  kind: questionKind,
  position: z.number(),
  isActive: z.boolean(),
});
const availabilityMark = z.object({
  id: z.string(),
  submissionId: z.string(),
  templateId: z.string(),
  mark,
});
const submission = z.object({
  id: z.string(),
  employeeId: z.string(),
  weekStart: z.string(),
  minShifts: z.number().nullable(),
  maxShifts: z.number().nullable(),
  doubleShift: z.enum(["yes", "no", "if_needed"]).nullable(),
  note: z.string(),
  answers: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])),
  submittedAt: z.string().nullable(),
  updatedAt: z.string(),
});
const template = z.object({
  id: z.string(),
  weekday: z.number(),
  name: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  updatedAt: z.string(),
});
/** Equal start/end is refused (the DB CHECK too); end < start = next day. */
const hasLength = (v: { startTime: string; endTime: string }) => v.startTime !== v.endTime;

export function createShiftsIntents(logic: ShiftsLogic) {
  return [
    // --- access -------------------------------------------------------------
    defineIntent({
      name: "shifts.my_access",
      description:
        "Whether the current user is a manager of the shifts tool and/or an employee taking part in shifts",
      input: z.object({}),
      output: z.object({ isAdmin: z.boolean(), isEmployee: z.boolean() }),
      handler: (input, ctx) => logic.myAccess(input, ctx),
    }),

    // --- the employee's week (stage 2) --------------------------------------
    defineIntent({
      name: "shifts.open_weeks",
      description:
        "The next weeks (their Sundays as YYYY-MM-DD, nearest first) still open for submitting availability — a week whose deadline passed is skipped",
      input: z.object({}),
      output: z.object({ weeks: z.array(z.string()) }),
      handler: (input, ctx) => logic.openWeeks(input, ctx),
    }),
    defineIntent({
      name: "shifts.my_week",
      description:
        "The current user's availability submission for a week (its Sunday as YYYY-MM-DD): the week's deadline settings, their submission and their marks",
      input: weekInput,
      output: z.object({
        week: shiftWeek.nullable(),
        reopen: weekReopen.nullable(),
        submission: submission.nullable(),
        marks: z.array(availabilityMark),
      }),
      handler: (input, ctx) => logic.myWeek(input, ctx),
    }),
    defineIntent({
      name: "shifts.set_mark",
      description:
        "Mark one shift in the current user's week as cannot / prefer, or can (removes the mark). Refused after the week's deadline",
      input: weekInput.extend({ templateId: z.string().min(1), mark: z.enum(["can", "cannot", "prefer"]) }),
      output: z.object({ submissionId: z.string(), mark: availabilityMark.nullable(), updatedAt: z.string() }),
      handler: (input, ctx) => logic.setMark(input, ctx),
    }),
    defineIntent({
      name: "shifts.set_answers",
      description:
        "Answer the built-in weekly questions for the current user: how many shifts (min/max, sent together), double shifts (yes/no/if_needed), a one-line note. Only the fields sent change. Refused after the deadline",
      input: weekInput
        .extend({
          minShifts: z.number().int().min(0).max(SHIFTS_COUNT_MAX).nullable().optional(),
          maxShifts: z.number().int().min(0).max(SHIFTS_COUNT_MAX).nullable().optional(),
          doubleShift: z.enum(["yes", "no", "if_needed"]).nullable().optional(),
          note: z.string().trim().max(SUBMISSION_NOTE_MAX).optional(),
        })
        .refine(
          (v) => v.minShifts == null || v.maxShifts == null || v.minShifts <= v.maxShifts,
          { message: "max must not be below min" },
        ),
      output: z.object({ submissionId: z.string(), updatedAt: z.string() }),
      handler: (input, ctx) => logic.setAnswers(input, ctx),
    }),
    defineIntent({
      name: "shifts.week_overview",
      description:
        "The manager's view of a week (its Sunday as YYYY-MM-DD): the deadline settings, every employee's submission and marks",
      input: weekInput,
      output: z.object({
        week: shiftWeek.nullable(),
        submissions: z.array(submission),
        marks: z.array(availabilityMark),
        reopens: z.array(weekReopen),
      }),
      handler: (input, ctx) => logic.weekOverview(input, ctx),
    }),
    defineIntent({
      name: "shifts.set_week_deadline",
      description:
        "Manager: set the submission deadline for a week (its Sunday as YYYY-MM-DD). Now = close the week; a later time = reopen it for everyone",
      input: weekInput.extend({ deadlineAt: isoInstant }),
      output: shiftWeek,
      handler: (input, ctx) => logic.setWeekDeadline(input, ctx),
    }),
    // --- the manager's own questions (part 7) --------------------------------
    defineIntent({
      name: "shifts.list_questions",
      description: "The manager's own questions for the weekly availability submission, in order (active and turned off)",
      input: z.object({}),
      output: z.array(question),
      handler: (input, ctx) => logic.listQuestions(input, ctx),
    }),
    defineIntent({
      name: "shifts.create_question",
      description: "Manager: add a question to the weekly submission — its text and kind (yes_no, number, text)",
      input: z.object({ label: questionLabel, kind: questionKind }),
      output: question,
      handler: (input, ctx) => logic.createQuestion(input, ctx),
    }),
    defineIntent({
      name: "shifts.rename_question",
      description: "Manager: change a question's text",
      input: z.object({ id: z.string().min(1), label: questionLabel }),
      output: z.object({ id: z.string() }),
      handler: (input, ctx) => logic.renameQuestion(input, ctx),
    }),
    defineIntent({
      name: "shifts.set_question_active",
      description: "Manager: turn a question on or off (questions are never deleted; old answers stay readable)",
      input: z.object({ id: z.string().min(1), isActive: z.boolean() }),
      output: z.object({ id: z.string() }),
      handler: (input, ctx) => logic.setQuestionActive(input, ctx),
    }),
    defineIntent({
      name: "shifts.reorder_questions",
      description: "Manager: set the order of the questions (every id, in the new order)",
      input: z.object({ ids: z.array(z.string().min(1)) }),
      output: z.object({ count: z.number() }),
      handler: (input, ctx) => logic.reorderQuestions(input, ctx),
    }),
    defineIntent({
      name: "shifts.set_question_answer",
      description:
        "Answer one of the manager's questions for the current user's week (null clears it). Refused after the deadline",
      input: weekInput.extend({
        questionId: z.string().min(1),
        value: z.union([z.boolean(), z.number(), z.string().trim().max(ANSWER_TEXT_MAX), z.null()]),
      }),
      output: z.object({ submissionId: z.string(), updatedAt: z.string() }),
      handler: (input, ctx) => logic.setQuestionAnswer(input, ctx),
    }),
    defineIntent({
      name: "shifts.reopen_employee",
      description:
        "Manager: let ONE employee change their submission for a closed week until a future time",
      input: weekInput.extend({ employeeId: z.string().min(1), until: isoInstant }),
      output: weekReopen,
      handler: (input, ctx) => logic.reopenEmployee(input, ctx),
    }),
    defineIntent({
      name: "shifts.submit_week",
      description: "Submit (or re-submit) the current user's availability for a week. Refused after the deadline",
      input: weekInput,
      output: z.object({ submissionId: z.string(), submittedAt: z.string() }),
      handler: (input, ctx) => logic.submitWeek(input, ctx),
    }),

    // --- positions ----------------------------------------------------------
    defineIntent({
      name: "shifts.list_positions",
      description: "List the restaurant's job positions (waiter, cook…) in the current organization",
      input: z.object({}),
      output: z.array(position),
      handler: (input, ctx) => logic.listPositions(input, ctx),
    }),
    defineIntent({
      name: "shifts.create_position",
      description: "Add a job position (e.g. waiter, cook, bartender)",
      input: z.object({ name: positionName, position: z.number().int().min(0) }),
      output: id,
      handler: (input, ctx) => logic.createPosition(input, ctx),
    }),
    defineIntent({
      name: "shifts.rename_position",
      description: "Rename a job position",
      input: z.object({ id: z.string(), name: positionName }),
      output: id,
      handler: (input, ctx) => logic.renamePosition(input, ctx),
    }),
    defineIntent({
      name: "shifts.reorder_positions",
      description: "Set the display order of the job positions",
      input: z.object({ ids: z.array(z.string()).min(1).max(BATCH_MAX) }),
      output: z.object({ count: z.number() }),
      handler: (input, ctx) => logic.reorderPositions(input, ctx),
    }),
    defineIntent({
      name: "shifts.delete_position",
      description: "Delete a job position (refused while a shift still requires it)",
      input: id,
      output: id,
      handler: (input, ctx) => logic.deletePosition(input, ctx),
    }),

    // --- org members + employees in the tool --------------------------------
    defineIntent({
      name: "shifts.list_org_members",
      description: "List the active members of the current organization with their contact (admin only; candidates for the shifts tool)",
      input: z.object({}),
      output: z.array(orgMember),
      handler: (input, ctx) => logic.listOrgMembers(input, ctx),
    }),
    defineIntent({
      name: "shifts.list_employees",
      description: "List the members taking part in shifts",
      input: z.object({}),
      output: z.array(employee),
      handler: (input, ctx) => logic.listEmployees(input, ctx),
    }),
    defineIntent({
      name: "shifts.add_employees",
      description: "Add one or more org members to the shifts tool",
      input: z.object({ userIds: z.array(z.string().min(1)).min(1).max(BATCH_MAX) }),
      output: z.object({ created: z.array(employee), failed: z.array(z.string()) }),
      handler: (input, ctx) => logic.addEmployees(input, ctx),
    }),
    defineIntent({
      name: "shifts.set_access_level",
      description: "Set an employee's access level in the shifts tool (employee or shift lead)",
      input: z.object({ id: z.string(), accessLevel }),
      output: id,
      handler: (input, ctx) => logic.setAccessLevel(input, ctx),
    }),
    defineIntent({
      name: "shifts.set_employee_left",
      description:
        "Manager: mark an employee as having left the shifts tool (left = true) or bring them back (left = false). Nothing is deleted: past schedules keep their name. A left employee is not offered for new shifts and the tool leaves their home screen",
      input: z.object({ id: z.string().min(1), left: z.boolean() }),
      output: employee,
      handler: (input, ctx) => logic.setEmployeeLeft(input, ctx),
    }),

    // --- employee ↔ position links ------------------------------------------
    defineIntent({
      name: "shifts.list_employee_positions",
      description: "List which positions each employee can fill",
      input: z.object({}),
      output: z.array(employeePosition),
      handler: (input, ctx) => logic.listEmployeePositions(input, ctx),
    }),
    defineIntent({
      name: "shifts.list_my_positions",
      description: "List the positions the current user can fill in the current organization",
      input: z.object({}),
      output: z.array(position),
      handler: (input, ctx) => logic.listMyPositions(input, ctx),
    }),
    defineIntent({
      name: "shifts.assign_position",
      description: "Let an employee fill a position",
      input: z.object({ employeeId: z.string().min(1), positionId: z.string().min(1) }),
      output: id,
      handler: (input, ctx) => logic.assignPosition(input, ctx),
    }),
    defineIntent({
      name: "shifts.unassign_position",
      description: "Remove a position from an employee",
      input: id,
      output: id,
      handler: (input, ctx) => logic.unassignPosition(input, ctx),
    }),

    // --- weekly shift templates ---------------------------------------------
    defineIntent({
      name: "shifts.list_templates",
      description: "List the recurring weekly shifts (0 = Sunday … 6 = Saturday)",
      input: z.object({}),
      output: z.array(template),
      handler: (input, ctx) => logic.listTemplates(input, ctx),
    }),
    defineIntent({
      name: "shifts.create_template",
      description:
        "Add a recurring shift on a weekday (HH:MM times; an end earlier than the start ends the next day)",
      input: z
        .object({ weekday, name: shiftName, startTime: hhmm, endTime: hhmm })
        .refine(hasLength, { message: "start and end must differ" }),
      output: id,
      handler: (input, ctx) => logic.createTemplate(input, ctx),
    }),
    defineIntent({
      name: "shifts.update_template",
      description: "Rename a recurring shift or change its hours",
      input: z
        .object({ id: z.string(), name: shiftName, startTime: hhmm, endTime: hhmm })
        .refine(hasLength, { message: "start and end must differ" }),
      output: id,
      handler: (input, ctx) => logic.updateTemplate(input, ctx),
    }),
    defineIntent({
      name: "shifts.delete_template",
      description: "Delete a recurring shift (its staffing requirements go with it)",
      input: id,
      output: id,
      handler: (input, ctx) => logic.deleteTemplate(input, ctx),
    }),
    defineIntent({
      name: "shifts.copy_day_to_all",
      description:
        "Replace every other weekday's shifts with copies of one day's shifts, including their staffing requirements",
      input: z.object({ weekday }),
      output: z.object({
        deleted: z.number(),
        created: z.number(),
        requirementsCopied: z.number(),
      }),
      handler: (input, ctx) => logic.copyDayToAll(input, ctx),
    }),

    // --- staffing requirements ----------------------------------------------
    defineIntent({
      name: "shifts.list_requirements",
      description: "List how many people of each position every shift needs",
      input: z.object({}),
      output: z.array(
        z.object({
          id: z.string(),
          templateId: z.string(),
          positionId: z.string(),
          requiredCount: z.number(),
        }),
      ),
      handler: (input, ctx) => logic.listRequirements(input, ctx),
    }),
    defineIntent({
      name: "shifts.set_requirement",
      description:
        "Set how many people of a position a shift needs (0 = not needed, which removes the requirement)",
      input: z.object({
        templateId: z.string().min(1),
        positionId: z.string().min(1),
        count: z.number().int().min(0).max(REQUIRED_MAX),
      }),
      output: z.object({ id: z.string().nullable() }),
      handler: (input, ctx) => logic.setRequirement(input, ctx),
    }),

    // --- the weekly schedule (stage 3) ---------------------------------------
    defineIntent({
      name: "shifts.get_schedule",
      description:
        "A week's schedule (its Sunday as YYYY-MM-DD): status, dated shifts, requirements and assignments. A draft is visible only to managers",
      input: scheduleWeekInput,
      output: scheduleBundle,
      handler: (input, ctx) => logic.getSchedule(input, ctx),
    }),
    defineIntent({
      name: "shifts.update_schedule_shift",
      description:
        "Manager: change a dated shift's name and hours for THIS WEEK only (the regular shift is not changed)",
      input: z.object({ id: z.string().min(1), name: shiftName, startTime: hhmm, endTime: hhmm }).refine(
        (v) => v.startTime !== v.endTime,
        { message: "start and end must differ" },
      ),
      output: scheduleBundle,
      handler: (input, ctx) => logic.updateScheduleShift(input, ctx),
    }),
    defineIntent({
      name: "shifts.set_schedule_requirement",
      description:
        "Manager: how many people of a position a dated shift needs, this week only (0 = not needed)",
      input: z.object({
        scheduleShiftId: z.string().min(1),
        positionId: z.string().min(1),
        count: z.number().int().min(0).max(REQUIRED_MAX),
      }),
      output: scheduleBundle,
      handler: (input, ctx) => logic.setScheduleRequirement(input, ctx),
    }),
    defineIntent({
      name: "shifts.delete_schedule_shift",
      description:
        "Manager: remove a dated shift from this week's schedule (its requirements and assignments go with it)",
      input: z.object({ id: z.string().min(1) }),
      output: scheduleBundle,
      handler: (input, ctx) => logic.deleteScheduleShift(input, ctx),
    }),
    defineIntent({
      name: "shifts.add_one_off_shift",
      description:
        "Manager: add a one-off shift on a date (YYYY-MM-DD) of a schedule's week, with a name and hours",
      input: z
        .object({
          scheduleId: z.string().min(1),
          date: isoDay.refine(isRealIsoDay, { message: "not a date" }),
          name: shiftName,
          startTime: hhmm,
          endTime: hhmm,
        })
        .refine((v) => v.startTime !== v.endTime, { message: "start and end must differ" }),
      output: scheduleBundle.extend({ createdId: z.string() }),
      handler: (input, ctx) => logic.addOneOffShift(input, ctx),
    }),
    defineIntent({
      name: "shifts.assign",
      description:
        "Manager: put an employee on a dated shift in a position they hold (one position per shift per employee)",
      input: z.object({
        scheduleShiftId: z.string().min(1),
        employeeId: z.string().min(1),
        positionId: z.string().min(1),
      }),
      output: scheduleBundle,
      handler: (input, ctx) => logic.assign(input, ctx),
    }),
    defineIntent({
      name: "shifts.unassign",
      description: "Manager: take an employee off a dated shift (by the assignment id)",
      input: z.object({ id: z.string().min(1) }),
      output: scheduleBundle,
      handler: (input, ctx) => logic.unassign(input, ctx),
    }),
    defineIntent({
      name: "shifts.change_assignment_position",
      description: "Manager: move an assignment to another position the employee holds",
      input: z.object({ id: z.string().min(1), positionId: z.string().min(1) }),
      output: scheduleBundle,
      handler: (input, ctx) => logic.changeAssignmentPosition(input, ctx),
    }),
    defineIntent({
      name: "shifts.positions_in_schedules",
      description:
        "Manager: the positions some weekly schedule still uses (they cannot be deleted)",
      input: z.object({}),
      output: z.object({ positionIds: z.array(z.string()) }),
      handler: (input, ctx) => logic.positionsInSchedules(input, ctx),
    }),
    defineIntent({
      name: "shifts.create_schedule",
      description:
        "Manager: create a week's schedule as a draft, copied from the regular weekly shifts and their requirements (returns the existing one if already created)",
      input: scheduleWeekInput,
      output: scheduleBundle,
      handler: (input, ctx) => logic.createSchedule(input, ctx),
    }),
    defineIntent({
      name: "shifts.my_schedule",
      description:
        "Employee: a week's PUBLISHED schedule (its Sunday as YYYY-MM-DD) — every dated shift, who is on it (names only) and in which position; published=false when not published yet",
      input: scheduleWeekInput,
      output: z.object({
        weekStart: z.string(),
        published: z.boolean(),
        meId: z.string(),
        shifts: z.array(
          z.object({ id: z.string(), date: z.string(), name: z.string(), startTime: z.string(), endTime: z.string() }),
        ),
        assignments: z.array(z.object({ shiftId: z.string(), employeeId: z.string(), positionId: z.string() })),
        positions: z.array(z.object({ id: z.string(), name: z.string(), position: z.number() })),
        people: z.array(z.object({ employeeId: z.string(), name: z.string().nullable(), former: z.boolean() })),
      }),
      handler: (input, ctx) => logic.mySchedule(input, ctx),
    }),
    defineIntent({
      name: "shifts.publish_schedule",
      description:
        "Manager: publish a week's schedule to the employees (they can read it from now on; later changes show at once)",
      input: scheduleWeekInput,
      output: scheduleBundle,
      handler: (input, ctx) => logic.publishSchedule(input, ctx),
    }),
  ];
}
