"use client";

/**
 * The manager's weekly SCHEDULE (stage 3) — the "סידור" tab.
 *
 *   week switch    → this week, next week, and any later week still open for
 *                    submitting (the same choice as the availability table).
 *   no schedule    → the week's submission status ("open until …, X/Y
 *                    submitted") and "Create the schedule from the regular
 *                    shifts", with the note that it is a COPY (decision 8).
 *   a schedule     → draft / published, a day strip (the week's real dates),
 *                    and a card per dated shift: name, hours (+1 overnight),
 *                    "changed this week" / "one-off", assigned/needed, and a
 *                    row per position ("0/2 · missing 2").
 *
 * Parts 3–5 add editing, assigning, the alerts and publishing on top of this.
 * Manager only (FullScreen); RLS needs shifts.manage for every write, and a
 * draft is unreadable to anyone else.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/i18n";
import { runIntentAction } from "@/cortex/actions";
import type { ScheduleBundle } from "../logic";
import type { WeekChoice } from "../nav";
import { dateOf, formatDayMonth, formatHours, isOvernight, weekdayLong, weekdayNarrow } from "../time";
import { weekStatus } from "../deadline";
import {
  compareShifts,
  isChangedThisWeek,
  isOneOff,
  shiftStaffing,
  weekDates,
  type Schedule,
  type ScheduleShift,
} from "../schedule";
import { visibleEmployees } from "../people";
import { useClockFormat } from "../clockFormat";
import { SCHEDULE_POSITIONS_KEY, scheduleKey, useShiftSchedule } from "@/lib/query/useShiftSchedule";
import { SHIFT_TEMPLATES_KEY, useShiftTemplates } from "@/lib/query/useShiftTemplates";
import { sortPositions, useShiftPositions } from "@/lib/query/useShiftPositions";
import { useOrgMembers, useShiftEmployees } from "@/lib/query/useShiftsStaff";
import { useOpenWeeks, useWeekOverview } from "@/lib/query/useShiftAvailability";
import { StatusLine } from "./WeekSettingsSheet";
import { WeekSwitch, chosenWeek, useThisWeek, weekOptions } from "./WeekSwitch";
import { JoinBanner } from "./JoinBanner";
import { EmptyCard, SKELETON, ToolHeader, WriteErrorBanner, useMounted, type WriteErrorCode } from "./shared";

export function ScheduleScreen({
  orgId,
  week,
  onWeekChange,
  day,
  onDayChange,
}: {
  orgId: string;
  week: WeekChoice;
  onWeekChange: (next: WeekChoice) => void;
  /** The weekday shown (0 = Sunday) from the URL; null = today / Sunday. */
  day: number | null;
  onDayChange: (weekday: number) => void;
}) {
  const { t } = useI18n();
  const thisWeek = useThisWeek();
  const { openWeeks, isError: openWeeksError } = useOpenWeeks();
  const options = weekOptions(thisWeek, openWeeks, true);
  const weekKey = chosenWeek(thisWeek, options, week);

  const scheduleQ = useShiftSchedule(weekKey);
  const templatesQ = useShiftTemplates();
  const positionsQ = useShiftPositions();

  const loading = weekKey === null || scheduleQ.isLoading || templatesQ.isLoading || positionsQ.isLoading;
  const failed = openWeeksError || scheduleQ.isError || templatesQ.isError || positionsQ.isError;

  const bundle = scheduleQ.bundle;
  const status = bundle?.schedule?.status ?? null;

  return (
    <>
      <ToolHeader
        title={t("shifts.scheduleTitle")}
        subtitle={t("shifts.name")}
        action={
          status ? (
            <span
              className={`rounded-pill px-sm py-2xs type-caption ${
                status === "published" ? "bg-app-coral text-on-fill" : "bg-hairline text-ink"
              }`}
            >
              {t(status === "published" ? "shifts.schedulePublished" : "shifts.scheduleDraft")}
            </span>
          ) : undefined
        }
      />
      <JoinBanner orgId={orgId} />
      <WeekSwitch thisWeek={thisWeek} options={options} selected={weekKey} onChange={onWeekChange} />

      {failed ? (
        <EmptyCard titleKey="shifts.loadFailed" />
      ) : loading || !bundle || weekKey === null ? (
        <ul className="flex flex-col gap-xs" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className={`h-28 ${SKELETON}`} />
          ))}
        </ul>
      ) : bundle.schedule === null || bundle.shifts.length === 0 ? (
        // No schedule — or an EMPTY one (a create that failed half-way): the
        // server fills an empty schedule on "create". Keyed by week: a "creating…" or an error never carries to another week.
        <NoSchedule key={weekKey} weekKey={weekKey} hasTemplates={templatesQ.templates.length > 0} />
      ) : (
        <ScheduleDays
          weekKey={weekKey}
          thisWeek={thisWeek}
          schedule={bundle.schedule}
          bundle={bundle}
          day={day}
          onDayChange={onDayChange}
          positions={positionsQ.positions}
        />
      )}
    </>
  );
}

/** No schedule for the week yet: the submission status + "create". */
function NoSchedule({ weekKey, hasTemplates }: { weekKey: string; hasTemplates: boolean }) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const { overview } = useWeekOverview(weekKey);
  const employeesQ = useShiftEmployees();
  const membersQ = useOrgMembers();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<WriteErrorCode | null>(null);

  const people = visibleEmployees(employeesQ.employees, membersQ.members, locale);
  const submitted = overview
    ? people.filter((p) => overview.submissions.some((s) => s.employeeId === p.id && s.submittedAt != null))
        .length
    : null;
  const status = overview ? weekStatus(new Date(), weekKey, overview.week) : null;
  const fmtTime = (d: Date) =>
    new Intl.DateTimeFormat(locale, {
      weekday: "long",
      day: "numeric",
      month: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);

  async function create() {
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const res = await runIntentAction("shifts.create_schedule", { weekStart: weekKey });
      if (res.ok) {
        queryClient.setQueryData<ScheduleBundle>(scheduleKey(weekKey), res.data as ScheduleBundle);
        // Another device may have been filling it at the same moment — refetch
        // rather than trust a possibly half-built answer.
        void queryClient.invalidateQueries({ queryKey: scheduleKey(weekKey) });
        void queryClient.invalidateQueries({ queryKey: SCHEDULE_POSITIONS_KEY });
      } else {
        // E.g. the regular shifts were all deleted meanwhile — refetch them so
        // the screen shows "no regular shifts" instead of a bare error.
        void queryClient.invalidateQueries({ queryKey: SHIFT_TEMPLATES_KEY });
        if (mounted.current) setError(res.code);
      }
    } finally {
      if (mounted.current) setCreating(false);
    }
  }

  return (
    <>
      {status && submitted !== null ? (
        <div className="flex items-center justify-between gap-sm rounded-lg bg-card px-md py-sm">
          <StatusLine status={status} fmtTime={fmtTime} />
          {people.length > 0 ? (
            <span className="shrink-0 type-label text-ink">
              {t("shifts.submittedCount")
                .replace("{x}", String(submitted))
                .replace("{y}", String(people.length))}
            </span>
          ) : null}
        </div>
      ) : null}
      <WriteErrorBanner code={error} />
      {hasTemplates ? (
        <div className="flex flex-col items-center gap-sm rounded-lg bg-card px-lg py-xl text-center">
          <p className="type-heading text-ink">{t("shifts.noScheduleTitle")}</p>
          <button
            type="button"
            disabled={creating}
            onClick={() => void create()}
            className="min-h-11 rounded-pill bg-app-coral px-lg type-label text-on-fill interactive motion-safe:active:scale-[0.97] disabled:opacity-60"
          >
            {t(creating ? "shifts.creatingSchedule" : "shifts.createSchedule")}
          </button>
          <p className="max-w-[32ch] type-caption text-muted">{t("shifts.scheduleCopyNote")}</p>
        </div>
      ) : (
        <EmptyCard titleKey="shifts.noTemplatesForScheduleTitle" hintKey="shifts.noTemplatesForScheduleHint" />
      )}
    </>
  );
}

/** A schedule: the day strip + the chosen day's shift cards. */
function ScheduleDays({
  weekKey,
  thisWeek,
  schedule,
  bundle,
  day,
  onDayChange,
  positions,
}: {
  weekKey: string;
  thisWeek: string | null;
  schedule: Schedule;
  bundle: ScheduleBundle;
  day: number | null;
  onDayChange: (weekday: number) => void;
  positions: Parameters<typeof sortPositions>[0];
}) {
  const { t, locale } = useI18n();
  const dates = weekDates(weekKey);
  // Default: today when looking at this week, else the week's Sunday.
  const selected = day ?? (weekKey === thisWeek ? new Date().getDay() : 0);
  const selectedDate = dates[selected] ?? dates[0]!;
  const sorted = sortPositions(positions, locale);
  const order = sorted.map((p) => p.id);
  const nameOf = new Map(sorted.map((p) => [p.id, p.name]));

  const dayShifts = bundle.shifts.filter((s) => s.date === selectedDate).sort(compareShifts);

  return (
    <>
      <div role="tablist" aria-label={t("shifts.daysLabel")} className="grid grid-cols-7 gap-2xs">
        {dates.map((iso, wd) => {
          const active = wd === selected;
          return (
            <button
              key={iso}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={`${weekdayLong(wd, locale)} ${formatDayMonth(dateOf(iso), locale)}`}
              onClick={() => onDayChange(wd)}
              className={`flex h-12 flex-col items-center justify-center rounded-lg interactive motion-safe:active:scale-[0.97] ${
                active ? "bg-app-coral text-on-fill" : "bg-card text-ink"
              }`}
            >
              <span className="type-label">{weekdayNarrow(wd, locale)}</span>
              <span className={`type-caption ${active ? "text-on-fill" : "text-muted"}`}>
                {dateOf(iso).getDate()}
              </span>
            </button>
          );
        })}
      </div>

      <h2 className="type-label text-ink">
        {weekdayLong(selected, locale)} {formatDayMonth(dateOf(selectedDate), locale)}
      </h2>

      {dayShifts.length === 0 ? (
        <EmptyCard titleKey="shifts.scheduleDayEmpty" />
      ) : (
        <ul className="flex flex-col gap-sm">
          {dayShifts.map((s) => (
            <ScheduleShiftCard
              key={s.id}
              shift={s}
              bundle={bundle}
              oneOff={isOneOff(s, schedule)}
              changed={isChangedThisWeek(s, schedule)}
              order={order}
              nameOf={nameOf}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function ScheduleShiftCard({
  shift,
  bundle,
  oneOff,
  changed,
  order,
  nameOf,
}: {
  shift: ScheduleShift;
  bundle: ScheduleBundle;
  oneOff: boolean;
  changed: boolean;
  order: string[];
  nameOf: Map<string, string>;
}) {
  const { t, locale } = useI18n();
  const [clockFormat] = useClockFormat(locale);
  const staffing = shiftStaffing(shift.id, bundle.requirements, bundle.assignments, order);
  const needed = staffing.reduce((sum, p) => sum + p.required, 0);
  const assigned = staffing.reduce((sum, p) => sum + p.assigned, 0);
  const missing = staffing.reduce((sum, p) => sum + p.missing, 0);

  return (
    <li className="flex flex-col gap-sm rounded-lg bg-card p-md">
      <div className="flex items-start justify-between gap-sm">
        <div className="flex min-w-0 flex-col gap-2xs">
          <span className="truncate type-heading text-ink">{shift.name}</span>
          <span dir="ltr" className="flex items-baseline gap-2xs self-start type-caption text-muted">
            {formatHours(shift.startTime, shift.endTime, clockFormat, locale)}
            {isOvernight(shift.startTime, shift.endTime) ? (
              <span className="text-app-coral" title={t("shifts.endsNextDay")}>
                {t("shifts.nextDayMark")}
              </span>
            ) : null}
          </span>
          {oneOff ? (
            <span className="self-start rounded-pill bg-hairline px-xs py-2xs type-caption text-ink">
              {t("shifts.oneOffShift")}
            </span>
          ) : changed ? (
            <span className="self-start rounded-pill bg-app-coral/15 px-xs py-2xs type-caption text-app-coral">
              {t("shifts.changedThisWeek")}
            </span>
          ) : null}
        </div>
        {needed > 0 ? (
          <span
            className={`shrink-0 rounded-pill px-sm py-2xs type-caption ${
              missing > 0 ? "bg-danger/10 text-danger" : "bg-app-coral/15 text-app-coral"
            }`}
          >
            {t("shifts.assignedOfNeeded")
              .replace("{x}", String(assigned))
              .replace("{y}", String(needed))}
          </span>
        ) : (
          <span className="shrink-0 type-caption text-muted">{t("shifts.needNotSet")}</span>
        )}
      </div>

      {staffing.length > 0 ? (
        <ul className="flex flex-col divide-y divide-hairline">
          {staffing.map((p) => (
            <li key={p.positionId} className="flex items-center justify-between gap-sm py-xs">
              <span className="min-w-0 truncate type-body text-ink">
                {nameOf.get(p.positionId) ?? t("shifts.unknownPosition")}
              </span>
              <span className={`shrink-0 type-label ${p.missing > 0 ? "text-danger" : "text-muted"}`}>
                {t("shifts.assignedOfNeeded")
                  .replace("{x}", String(p.assigned))
                  .replace("{y}", String(p.required))}
                {p.missing > 0
                  ? ` · ${
                      p.missing === 1
                        ? t("shifts.missingOne")
                        : t("shifts.missingMany").replace("{n}", String(p.missing))
                    }`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
