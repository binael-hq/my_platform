/**
 * Shifts schedule rules smoke (stage 3) — the PURE rules in `schedule.ts`, no
 * DB, no browser. Run:  npx tsx src/tools/shifts/__demo__/schedule-smoke.ts
 * (from apps/cortex), or  pnpm --filter @platform/cortex smoke:shifts-schedule. Exits non-zero on any failed assertion.
 */
import { strict as assert } from "node:assert";
import {
  addIsoDays,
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

console.log(`\n${passed} checks passed`);
