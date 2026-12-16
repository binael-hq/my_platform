"use client";

/**
 * Assigning people (stage 3, part 4).
 *
 *   AssignSheet      → for ONE position on ONE dated shift: only employees who
 *                      hold the position, have not left, and are not on this
 *                      shift yet, grouped by what they said for it — ★ prefer,
 *                      · can, ? no info, ? not submitted, ✕ can't
 *                      (red; still allowed). Each shows how many shifts they
 *                      already have this week. [+] assigns; the sheet stays
 *                      open (assigning past the need is allowed) until closed. At the bottom: who is
 *                      already on the shift, and how many are not shown (no
 *                      such position).
 *   AssignmentSheet  → a tap on someone's chip: "remove from the shift" or
 *                      "change position" (only positions they hold; not for
 *                      someone who left — only "remove" for them).
 *
 * Every write returns the week's whole schedule, which replaces the cache. A
 * failed write refetches the week and the people (another device may have
 * removed the row, marked someone left or taken a position away), so a stale
 * sheet closes or the person drops out of the list.
 * Manager only; RLS needs shifts.manage, and the server re-checks "holds the
 * position, has not left" (assertAssignable).
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n, type MessageKey } from "@/i18n";
import { runIntentAction } from "@/cortex/actions";
import { PlusIcon } from "@/components/icons";
import type { ScheduleBundle } from "../logic";
import {
  AVAILABILITY_ORDER,
  shiftStaffing,
  shiftsPerEmployee,
  type Assignment,
  type Availability,
  type ScheduleShift,
} from "../schedule";
import { SCHEDULE_POSITIONS_KEY, scheduleKey } from "@/lib/query/useShiftSchedule";
import { SHIFT_EMPLOYEES_KEY, SHIFT_EMPLOYEE_POSITIONS_KEY } from "@/lib/query/useShiftsStaff";
import { BottomSheet, WriteErrorBanner, useMounted, type WriteErrorCode } from "./shared";
import { isolate } from "./ScheduleShiftSheets";

/** Who someone is, for chips and lists (built once per render by the screen). */
export interface PeopleIndex {
  /** Display name; "former employee" when they left the org. */
  name: (employeeId: string) => string;
  /** Marked "left" in the tool. */
  left: (employeeId: string) => boolean;
  /** What they said for a dated shift (its template decides). */
  availability: (employeeId: string, templateId: string | null) => Availability;
  /** Active employees (not left, still in the org), A–Z. */
  active: ReadonlyArray<{ id: string }>;
  /** Position ids each employee holds. */
  positionsOf: (employeeId: string) => ReadonlySet<string>;
  /** How many shifts they asked for in the week's SUBMITTED form; null = not
   * submitted / left blank. */
  request: (employeeId: string) => { min: number | null; max: number | null } | null;
}

/** "asked 4–8" / "asked at least 4" / "asked up to 8" / "asked 4". */
function requestText(req: { min: number | null; max: number | null }, t: (k: MessageKey) => string): string {
  const { min, max } = req;
  if (min != null && max != null)
    return min === max
      ? t("shifts.requestedExact").replace("{n}", String(min))
      : // Left-to-right isolate: in Hebrew "4–8" would otherwise show as "8–4".
        t("shifts.requestedRange").replace("{min}–{max}", `\u2066${min}–${max}\u2069`);
  if (min != null) return t("shifts.requestedMin").replace("{min}", String(min));
  return t("shifts.requestedMax").replace("{max}", String(max));
}

const GROUP_LABEL: Record<Availability, MessageKey> = {
  prefer: "shifts.rowPrefer",
  can: "shifts.rowCan",
  unknown: "shifts.rowNoInfo",
  none: "shifts.rowNotSubmitted",
  cannot: "shifts.rowCannot",
};

/** ★ / ✕ marker on a chip or a row — prefer and can't only. */
export function AvailabilityMark({ value }: { value: Availability }) {
  const { t } = useI18n();
  if (value === "prefer")
    return (
      <span role="img" aria-label={t("shifts.rowPrefer")} className="text-app-coral">
        ★
      </span>
    );
  if (value === "cannot")
    return (
      <span role="img" aria-label={t("shifts.rowCannot")} className="text-danger">
        ✕
      </span>
    );
  return null;
}

function useScheduleWrite(weekKey: string) {
  const queryClient = useQueryClient();
  return async (name: string, input: Record<string, unknown>): Promise<WriteErrorCode | null> => {
    const res = await runIntentAction(name, input);
    if (!res.ok) {
      void queryClient.invalidateQueries({ queryKey: scheduleKey(weekKey) });
      void queryClient.invalidateQueries({ queryKey: SHIFT_EMPLOYEES_KEY });
      void queryClient.invalidateQueries({ queryKey: SHIFT_EMPLOYEE_POSITIONS_KEY });
      return res.code;
    }
    queryClient.setQueryData<ScheduleBundle>(scheduleKey(weekKey), res.data as ScheduleBundle);
    // Assignments count as "position in use" for the Positions screen.
    void queryClient.invalidateQueries({ queryKey: SCHEDULE_POSITIONS_KEY });
    return null;
  };
}

export function AssignSheet({
  weekKey,
  shift,
  positionId,
  positionName,
  dayLabel,
  bundle,
  people,
  onClose,
}: {
  weekKey: string;
  shift: ScheduleShift;
  positionId: string;
  positionName: string;
  dayLabel: string;
  bundle: ScheduleBundle;
  people: PeopleIndex;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const mounted = useMounted();
  const write = useScheduleWrite(weekKey);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<WriteErrorCode | null>(null);

  const onShift = bundle.assignments.filter((a) => a.scheduleShiftId === shift.id);
  const onShiftIds = new Set(onShift.map((a) => a.employeeId));
  const staffing = shiftStaffing(shift.id, bundle.requirements, bundle.assignments, [positionId]).find(
    (p) => p.positionId === positionId,
  );
  const missing = staffing?.missing ?? 0;
  const perEmployee = shiftsPerEmployee(bundle.assignments);

  const holders = people.active.filter((e) => people.positionsOf(e.id).has(positionId));
  const candidates = holders.filter((e) => !onShiftIds.has(e.id));
  const hidden = people.active.filter((e) => !people.positionsOf(e.id).has(positionId) && !onShiftIds.has(e.id));
  const groups = AVAILABILITY_ORDER.map((group) => ({
    group,
    members: candidates.filter((e) => people.availability(e.id, shift.templateId) === group),
  })).filter((g) => g.members.length > 0);

  async function assign(employeeId: string) {
    if (pending !== null) return;
    setPending(employeeId);
    setError(null);
    try {
      const code = await write("shifts.assign", { scheduleShiftId: shift.id, employeeId, positionId });
      if (code && mounted.current) setError(code);
    } finally {
      if (mounted.current) setPending(null);
    }
  }

  const title = t("shifts.assignTitle")
    .replace("{position}", isolate(positionName))
    .replace("{shift}", isolate(shift.name))
    .replace("{day}", dayLabel);

  return (
    <BottomSheet title={title} onClose={onClose}>
      <p className={`type-label ${missing > 0 ? "text-danger" : "text-app-coral"}`}>
        {(staffing?.required ?? 0) === 0
          ? t("shifts.noRequirementForPosition")
          : missing > 0
            ? missing === 1
              ? t("shifts.needOneMore")
              : t("shifts.needMore").replace("{n}", String(missing))
            : t("shifts.positionFull")}
      </p>
      <WriteErrorBanner code={error} />

      {candidates.length === 0 ? (
        <p className="type-caption text-muted">{t("shifts.noCandidates")}</p>
      ) : (
        <div className="flex flex-col gap-sm">
          {groups.map(({ group, members }) => (
            <section key={group} aria-label={t(GROUP_LABEL[group])} className="flex flex-col gap-2xs">
              <h3 className={`type-caption ${group === "cannot" ? "text-danger" : "text-muted"}`}>
                {t(GROUP_LABEL[group])}
              </h3>
              <ul className="flex flex-col divide-y divide-hairline">
                {members.map((e) => {
                  const count = perEmployee.get(e.id) ?? 0;
                  const name = people.name(e.id);
                  const req = people.request(e.id);
                  return (
                    <li key={e.id} className="flex items-center gap-sm py-xs">
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span
                          className={`flex items-center gap-2xs truncate type-body ${
                            group === "cannot" ? "text-danger" : "text-ink"
                          }`}
                        >
                          <AvailabilityMark value={group} />
                          <span className="truncate">{name}</span>
                        </span>
                        <span className="type-caption text-muted">
                          {count === 1
                            ? t("shifts.shiftsThisWeekOne")
                            : t("shifts.shiftsThisWeek").replace("{n}", String(count))}
                          {req ? ` · ${requestText(req, t)}` : ""}
                        </span>
                      </span>
                      <button
                        type="button"
                        aria-label={t("shifts.assignPerson").replace("{name}", name)}
                        disabled={pending !== null}
                        onClick={() => void assign(e.id)}
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full interactive motion-safe:active:scale-[0.97] disabled:opacity-60 ${
                          // "Can't" stays possible, but never looks like the obvious pick.
                          group === "cannot" ? "border border-danger bg-transparent text-danger" : "bg-app-coral text-on-fill"
                        }`}
                      >
                        <PlusIcon width={18} height={18} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2xs border-t border-hairline pt-sm type-caption text-muted">
        {onShift.length > 0 ? (
          <p>
            {t("shifts.alreadyOnShift").replace(
              "{names}",
              new Intl.ListFormat(locale, { type: "conjunction" }).format(
                onShift.map((a) => people.name(a.employeeId)),
              ),
            )}
          </p>
        ) : null}
        {hidden.length > 0 ? (
          <p>
            {(hidden.length === 1 ? t("shifts.hiddenNoPositionOne") : t("shifts.hiddenNoPosition"))
              .replace("{n}", String(hidden.length))
              .replace("{position}", isolate(positionName))}
          </p>
        ) : null}
      </div>
    </BottomSheet>
  );
}

export function AssignmentSheet({
  weekKey,
  assignment,
  shift,
  positions,
  people,
  onClose,
}: {
  weekKey: string;
  assignment: Assignment;
  shift: ScheduleShift;
  /** Every position, in display order. */
  positions: ReadonlyArray<{ id: string; name: string }>;
  people: PeopleIndex;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const mounted = useMounted();
  const write = useScheduleWrite(weekKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<WriteErrorCode | null>(null);

  const name = people.name(assignment.employeeId);
  const held = people.positionsOf(assignment.employeeId);
  // Someone who left can't be (re)assigned — the server refuses — so only "remove".
  const others = people.left(assignment.employeeId)
    ? []
    : positions.filter((p) => p.id !== assignment.positionId && held.has(p.id));
  const current = positions.find((p) => p.id === assignment.positionId)?.name ?? t("shifts.unknownPosition");
  const availability = people.availability(assignment.employeeId, shift.templateId);

  async function run(intent: string, input: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const code = await write(intent, input);
      if (!code) onClose();
      else if (mounted.current) setError(code);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <BottomSheet title={name} onClose={onClose}>
      <p className="type-label text-muted">
        {t("shifts.assignmentIn")
          .replace("{position}", isolate(current))
          .replace("{shift}", isolate(shift.name))}
      </p>
      {availability === "cannot" ? (
        <p role="note" className="rounded-md bg-danger/10 px-sm py-xs type-label text-danger">
          ✕ {t("shifts.assignedDespiteCannot")}
        </p>
      ) : null}
      <WriteErrorBanner code={error} />

      {others.length > 0 ? (
        <section aria-labelledby="change-position" className="flex flex-col gap-xs">
          <h3 id="change-position" className="type-label text-ink">
            {t("shifts.changePosition")}
          </h3>
          <div className="flex flex-wrap gap-xs">
            {others.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                onClick={() => void run("shifts.change_assignment_position", { id: assignment.id, positionId: p.id })}
                className="min-h-11 rounded-pill bg-hairline px-md type-label text-ink interactive motion-safe:active:scale-[0.97] disabled:opacity-60"
              >
                {p.name}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <button
        type="button"
        disabled={busy}
        onClick={() => void run("shifts.unassign", { id: assignment.id })}
        className="min-h-11 rounded-md bg-danger/10 py-sm type-label text-danger interactive motion-safe:active:scale-[0.97] disabled:opacity-60"
      >
        {t("shifts.removeFromShift")}
      </button>
    </BottomSheet>
  );
}
