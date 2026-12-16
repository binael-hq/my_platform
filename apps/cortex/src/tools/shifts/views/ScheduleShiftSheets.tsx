"use client";

/**
 * Changing the schedule FOR THIS WEEK ONLY (stage 3, part 3) — the regular
 * shifts are never touched (decision 8):
 *
 *   EditScheduleShiftSheet  → "how many of each position" (− count +, each tap
 *                             saves), the name and hours (Save), and "delete
 *                             for this week" behind a confirm that says how
 *                             many assignments go with it.
 *   AddOneOffSheet          → a shift that exists only on this date; once
 *                             added, its edit sheet opens (to set how many).
 *
 * Every write returns the week's whole schedule, which replaces the cache —
 * no optimistic guessing. Manager only; RLS needs shifts.manage.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/i18n";
import { runIntentAction } from "@/cortex/actions";
import { MinusIcon, PlusIcon } from "@/components/icons";
import type { ScheduleBundle } from "../logic";
import type { ScheduleShift } from "../schedule";
import { REQUIRED_MAX } from "../intents";
import { SCHEDULE_POSITIONS_KEY, scheduleKey } from "@/lib/query/useShiftSchedule";
import { ShiftFields, type ShiftDraft } from "./ShiftForm";
import { BottomSheet, WriteErrorBanner, useMounted, type WriteErrorCode } from "./shared";

/** A user-typed name inside a sentence: a bidi isolate, so a Latin name keeps
 * its place in the RTL sentence (and vice versa). */
export const isolate = (s: string) => `\u2068${s}\u2069`;

const stepButton =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-hairline text-ink interactive motion-safe:active:scale-[0.97] disabled:opacity-40";

/** Runs a schedule write and puts the returned week into the cache. */
function useScheduleWrite(weekKey: string) {
  const queryClient = useQueryClient();
  return async (
    name: string,
    input: Record<string, unknown>,
  ): Promise<{ ok: true; bundle: ScheduleBundle } | { ok: false; code: WriteErrorCode }> => {
    const res = await runIntentAction(name, input);
    if (!res.ok) return { ok: false, code: res.code };
    const bundle = res.data as ScheduleBundle;
    queryClient.setQueryData<ScheduleBundle>(scheduleKey(weekKey), bundle);
    void queryClient.invalidateQueries({ queryKey: SCHEDULE_POSITIONS_KEY });
    return { ok: true, bundle };
  };
}

export function EditScheduleShiftSheet({
  weekKey,
  shift,
  bundle,
  dayShifts,
  positions,
  onClose,
}: {
  weekKey: string;
  shift: ScheduleShift;
  bundle: ScheduleBundle;
  /** The same day's dated shifts — for the duplicate-name check. */
  dayShifts: readonly ScheduleShift[];
  /** Every position, in display order. */
  positions: ReadonlyArray<{ id: string; name: string }>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const mounted = useMounted();
  const write = useScheduleWrite(weekKey);
  // ONE write at a time in this sheet: each answer is the whole week and
  // replaces the cache, so overlapping writes could land out of order and
  // show (then re-save) a stale count.
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<WriteErrorCode | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const countOf = (positionId: string) =>
    bundle.requirements.find((r) => r.scheduleShiftId === shift.id && r.positionId === positionId)
      ?.requiredCount ?? 0;
  const assignmentCount = bundle.assignments.filter((a) => a.scheduleShiftId === shift.id).length;

  async function setCount(positionId: string, count: number) {
    if (pending !== null) return;
    setPending(positionId);
    setError(null);
    try {
      const res = await write("shifts.set_schedule_requirement", {
        scheduleShiftId: shift.id,
        positionId,
        count,
      });
      if (!res.ok && mounted.current) setError(res.code);
    } finally {
      if (mounted.current) setPending(null);
    }
  }

  async function saveFields(draft: ShiftDraft): Promise<WriteErrorCode | null> {
    // Nothing changed → no write (a write would mark it "changed this week").
    if (draft.name === shift.name && draft.startTime === shift.startTime && draft.endTime === shift.endTime) {
      onClose();
      return null;
    }
    const res = await write("shifts.update_schedule_shift", { id: shift.id, ...draft });
    if (!res.ok) return res.code;
    onClose();
    return null;
  }

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await write("shifts.delete_schedule_shift", { id: shift.id });
      if (res.ok) onClose();
      else if (mounted.current) setError(res.code);
    } finally {
      if (mounted.current) setDeleting(false);
    }
  }

  return (
    <BottomSheet title={t("shifts.editForThisWeek").replace("{name}", isolate(shift.name))} onClose={onClose}>
      <p className="type-caption text-muted">{t("shifts.thisWeekOnlyNote")}</p>
      <WriteErrorBanner code={error} />

      {/* How many of each position — each tap saves. */}
      <section aria-labelledby="schedule-needs" className="flex flex-col gap-xs">
        <h3 id="schedule-needs" className="type-label text-ink">
          {t("shifts.peopleNeededTitle")}
        </h3>
        {positions.length === 0 ? (
          <p className="type-caption text-muted">{t("shifts.noPositionsDefined")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-hairline">
            {positions.map((p) => {
              const count = countOf(p.id);
              const busy = pending !== null;
              return (
                <li key={p.id} className="flex items-center gap-sm py-xs">
                  <span className="min-w-0 flex-1 truncate type-body text-ink">{p.name}</span>
                  <button
                    type="button"
                    aria-label={t("shifts.decreaseFor").replace("{name}", p.name)}
                    disabled={busy || count === 0}
                    onClick={() => void setCount(p.id, count - 1)}
                    className={stepButton}
                  >
                    <MinusIcon width={16} height={16} />
                  </button>
                  <span
                    className={`w-6 text-center type-heading ${count === 0 ? "text-muted" : "text-ink"}`}
                  >
                    {count}
                  </span>
                  <button
                    type="button"
                    aria-label={t("shifts.increaseFor").replace("{name}", p.name)}
                    disabled={busy || count >= REQUIRED_MAX}
                    onClick={() => void setCount(p.id, count + 1)}
                    className={stepButton}
                  >
                    <PlusIcon width={16} height={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Name and hours — saved together. */}
      <section aria-labelledby="schedule-fields" className="flex flex-col gap-xs border-t border-hairline pt-sm">
        <h3 id="schedule-fields" className="type-label text-ink">
          {t("shifts.nameAndHoursTitle")}
        </h3>
        <ShiftFields
          initial={{ name: shift.name, startTime: shift.startTime, endTime: shift.endTime }}
          dayShifts={dayShifts}
          editingId={shift.id}
          submitLabel={t("shifts.save")}
          onSubmit={saveFields}
          onCancel={onClose}
          autoFocus={false}
          cancelLabel={t("shifts.close")}
        />
      </section>

      {/* Delete for this week — two taps. */}
      <div className="border-t border-hairline pt-sm">
        {confirmingDelete ? (
          <div role="alert" className="flex flex-col gap-xs rounded-md bg-danger/10 px-sm py-xs">
            <p className="type-label text-danger">
              {t("shifts.confirmDeleteForWeek").replace("{name}", shift.name)}
              {assignmentCount > 0
                ? ` ${
                    assignmentCount === 1
                      ? t("shifts.assignmentsGoOne")
                      : t("shifts.assignmentsGoMany").replace("{n}", String(assignmentCount))
                  }`
                : ""}
            </p>
            <div className="flex gap-xs">
              <button
                type="button"
                disabled={deleting}
                onClick={() => void remove()}
                className="min-h-11 rounded-pill bg-danger px-md type-label text-on-fill interactive motion-safe:active:scale-[0.97] disabled:opacity-60"
              >
                {t(deleting ? "shifts.deleting" : "shifts.confirmDeleteForWeekYes")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className="min-h-11 rounded-pill bg-hairline px-md type-label text-ink interactive motion-safe:active:scale-[0.97]"
              >
                {t("shifts.cancel")}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            className="min-h-11 type-label text-danger underline interactive"
          >
            {t("shifts.deleteForThisWeek")}
          </button>
        )}
      </div>
    </BottomSheet>
  );
}

export function AddOneOffSheet({
  weekKey,
  scheduleId,
  date,
  dateLabel,
  dayShifts,
  onAdded,
  onClose,
}: {
  weekKey: string;
  scheduleId: string;
  /** "YYYY-MM-DD" — the day shown. */
  date: string;
  /** "Sunday 20.12" — for the title. */
  dateLabel: string;
  dayShifts: readonly ScheduleShift[];
  /** The new shift's id — the caller opens its edit sheet. */
  onAdded: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const write = useScheduleWrite(weekKey);

  async function add(draft: ShiftDraft): Promise<WriteErrorCode | null> {
    const res = await write("shifts.add_one_off_shift", { scheduleId, date, ...draft });
    if (!res.ok) return res.code;
    const { createdId } = res.bundle as ScheduleBundle & { createdId?: string };
    if (createdId) onAdded(createdId);
    else onClose();
    return null;
  }

  return (
    <BottomSheet title={t("shifts.addOneOffTitle").replace("{date}", dateLabel)} onClose={onClose}>
      <p className="type-caption text-muted">{t("shifts.oneOffNote")}</p>
      <ShiftFields
        initial={{ name: "", startTime: "", endTime: "" }}
        dayShifts={dayShifts}
        submitLabel={t("shifts.addShift")}
        onSubmit={add}
        onCancel={onClose}
      />
    </BottomSheet>
  );
}
