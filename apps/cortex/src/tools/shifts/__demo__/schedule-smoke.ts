/**
 * Shifts schedule rules smoke (stage 3) — the PURE rules in `schedule.ts`, no
 * DB, no browser. Run:  npx tsx src/tools/shifts/__demo__/schedule-smoke.ts
 * (from apps/cortex), or  pnpm --filter @platform/cortex smoke:shifts-schedule. Exits non-zero on any failed assertion.
 */
import { strict as assert } from "node:assert";
import {
  addIsoDays,
  availabilityFor,
  shiftsPerEmployee,
  scheduleAlerts,
  isChangedThisWeek,
  isInWeek,
  isOneOff,
  isRealIsoDay,
  planFromTemplates,
  shiftStaffing,
  weekDates,
  weekdayOfIso,
  type Schedule,
  type ScheduleShift,
} from "../schedule";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

const WEEK = "2026-12-20"; // a Sunday

check("dates: a week is Sunday..Saturday, across a month/year end", () => {
  assert.equal(weekdayOfIso(WEEK), 0);
  assert.deepEqual(weekDates("2026-12-27"), [
    "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02",
  ]);
  assert.equal(addIsoDays("2027-03-28", 1), "2027-03-29"); // around a DST change
  assert.ok(isInWeek("2026-12-26", WEEK));
  assert.ok(!isInWeek("2026-12-27", WEEK));
});

const templates = [
  { id: "t-eve-sun", weekday: 0, name: "ערב", startTime: "18:00", endTime: "02:00" },
  { id: "t-morn-sun", weekday: 0, name: "בוקר", startTime: "07:45", endTime: "15:00" },
  { id: "t-morn-fri", weekday: 5, name: "בוקר", startTime: "08:00", endTime: "14:00" },
  { id: "t-bad", weekday: 9, name: "x", startTime: "01:00", endTime: "02:00" },
];
const reqs = [
  { templateId: "t-morn-sun", positionId: "waiter", requiredCount: 2 },
  { templateId: "t-morn-sun", positionId: "cook", requiredCount: 1 },
  { templateId: "t-eve-sun", positionId: "waiter", requiredCount: 0 },
];

check("plan: one dated shift per template, in date/start order, requirements copied", () => {
  const plan = planFromTemplates(WEEK, templates, reqs);
  assert.equal(plan.length, 3, "the bad weekday is skipped");
  assert.deepEqual(
    plan.map((p) => [p.date, p.name]),
    [["2026-12-20", "בוקר"], ["2026-12-20", "ערב"], ["2026-12-25", "בוקר"]],
  );
  assert.deepEqual(plan[0]?.requirements, [
    { positionId: "waiter", requiredCount: 2 },
    { positionId: "cook", requiredCount: 1 },
  ]);
  assert.deepEqual(plan[1]?.requirements, [], "a 0 count is not copied");
});

const schedule: Schedule = {
  id: "sch", weekStart: WEEK, status: "draft", firstPublishedAt: null, lastPublishedAt: null,
  createdAt: "2026-12-15T21:00:00.000Z",
  updatedAt: "2026-12-15T21:00:00.000Z",
};
const shift: ScheduleShift = {
  id: "s1", scheduleId: "sch", date: WEEK, templateId: "t-morn-sun",
  name: "בוקר", startTime: "07:45", endTime: "15:00",
  // The DB spells the same instant with "+00:00".
  createdAt: "2026-12-15T21:00:00+00:00", updatedAt: "2026-12-15T21:00:00+00:00",
};
const sReqs = [
  { id: "r1", scheduleShiftId: "s1", positionId: "waiter", requiredCount: 2 },
  { id: "r2", scheduleShiftId: "s1", positionId: "cook", requiredCount: 1 },
];

check("labels: a fresh copy is neither one-off nor changed", () => {
  assert.equal(isOneOff(shift, schedule), false);
  assert.equal(isChangedThisWeek(shift, schedule), false);
});
check("labels: a copy edited later = changed (not one-off)", () => {
  const edited = { ...shift, updatedAt: "2026-12-16T08:00:00Z" };
  assert.equal(isChangedThisWeek(edited, schedule), true);
  assert.equal(isOneOff(edited, schedule), false);
});
check("labels: a copy whose regular shift was deleted (templateId null) is NOT one-off", () => {
  assert.equal(isOneOff({ ...shift, templateId: null }, schedule), false);
});
check("labels: a shift added later = one-off, never 'changed'", () => {
  const added = { ...shift, templateId: null, createdAt: "2026-12-16T08:00:00Z", updatedAt: "2026-12-17T08:00:00Z" };
  assert.equal(isOneOff(added, schedule), true);
  assert.equal(isChangedThisWeek(added, schedule), false);
});
check("dates: real calendar days only", () => {
  assert.ok(isRealIsoDay("2026-12-20"));
  assert.ok(!isRealIsoDay("2026-02-29"));
  assert.ok(!isRealIsoDay("2026-13-01"));
});

check("staffing: required vs assigned per position, missing never negative", () => {
  const assignments = [
    { id: "a1", scheduleShiftId: "s1", employeeId: "e1", positionId: "waiter", isShiftLead: false, source: "manual" as const },
    { id: "a2", scheduleShiftId: "s1", employeeId: "e2", positionId: "bar", isShiftLead: false, source: "manual" as const },
    { id: "a3", scheduleShiftId: "other", employeeId: "e3", positionId: "cook", isShiftLead: false, source: "manual" as const },
  ];
  assert.deepEqual(shiftStaffing("s1", sReqs, assignments, ["cook", "waiter", "bar"]), [
    { positionId: "cook", required: 1, assigned: 0, missing: 1 },
    { positionId: "waiter", required: 2, assigned: 1, missing: 1 },
    { positionId: "bar", required: 0, assigned: 1, missing: 0 },
  ]);
});

check("availability: prefer / can / cannot / not submitted / one-off", () => {
  const subs = [
    { id: "sub1", employeeId: "e1", submittedAt: "2026-12-10T10:00:00Z" },
    { id: "sub2", employeeId: "e2", submittedAt: "2026-12-10T10:00:00Z" },
    { id: "sub3", employeeId: "e3", submittedAt: null }, // saved, never submitted
  ];
  const marks = [
    { submissionId: "sub1", templateId: "t1", mark: "prefer" as const },
    { submissionId: "sub2", templateId: "t1", mark: "cannot" as const },
    { submissionId: "sub2", templateId: "t2", mark: "prefer" as const },
  ];
  assert.equal(availabilityFor("e1", "t1", subs, marks), "prefer");
  assert.equal(availabilityFor("e1", "t2", subs, marks), "can", "submitted, no mark = can");
  assert.equal(availabilityFor("e2", "t1", subs, marks), "cannot");
  assert.equal(availabilityFor("e3", "t1", subs, marks), "none", "not submitted");
  assert.equal(availabilityFor("e4", "t1", subs, marks), "none", "no submission at all");
  assert.equal(availabilityFor("e1", null, subs, marks), "unknown", "one-off");
});

check("shifts per employee: distinct dated shifts", () => {
  const a = (id: string, shift: string, emp: string) =>
    ({ id, scheduleShiftId: shift, employeeId: emp, positionId: "p", isShiftLead: false, source: "manual" as const });
  const m = shiftsPerEmployee([a("1", "s1", "e1"), a("2", "s2", "e1"), a("3", "s1", "e2")]);
  assert.equal(m.get("e1"), 2);
  assert.equal(m.get("e2"), 1);
  assert.equal(m.get("e3"), undefined);
});

check("alerts: missing per position, 'can't' per assignment, in schedule order", () => {
  const sh = (id: string, date: string, start: string, templateId: string | null) => ({
    id, scheduleId: "x", date, templateId, name: id, startTime: start, endTime: "23:00", createdAt: "c", updatedAt: "c",
  });
  const shifts = [sh("late", "2026-12-21", "18:00", "t2"), sh("early", "2026-12-20", "08:00", "t1")];
  const req = (shift: string, pos: string, n: number) => ({ id: `${shift}${pos}`, scheduleShiftId: shift, positionId: pos, requiredCount: n });
  const as = (id: string, shift: string, emp: string, pos: string) =>
    ({ id, scheduleShiftId: shift, employeeId: emp, positionId: pos, isShiftLead: false, source: "manual" as const });
  const requirements = [req("early", "p2", 1), req("early", "p1", 2), req("late", "p1", 1)];
  const assignments = [as("a1", "early", "e1", "p1"), as("a2", "late", "e2", "p1"), as("a3", "early", "e3", "p2")];
  const avail = (emp: string, t: string | null) => (emp === "e1" && t === "t1" ? "cannot" : emp === "e2" ? "cannot" : "can");
  const alerts = scheduleAlerts(shifts, requirements, assignments, avail, ["p1", "p2"]);
  assert.deepEqual(
    alerts.map((a) => `${a.shiftId}/${a.positionId}/${a.kind}${a.kind === "missing" ? a.missing : ""}`),
    ["early/p1/missing1", "early/p1/cannot", "late/p1/cannot"],
  );
  assert.equal(scheduleAlerts([], [], [], avail, []).length, 0);
});

console.log(`\n${passed} checks passed`);
