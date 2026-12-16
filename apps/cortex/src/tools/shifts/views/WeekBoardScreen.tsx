"use client";

/**
 * The manager's "Shifts" tab = the schedule by weeks (stage 3 follow-up).
 *
 *   paging      → ‹ › through every week, past and future; opens on this week.
 *   no schedule → "Not set up" + "Create the schedule from the regular shifts"
 *                 (NoSchedule, shared with the day view).
 *   a schedule  → draft / published, the alerts summary (a tap lists them, a
 *                 tap on one opens its day), and the weekly board — the same
 *                 table as the employee's (WeekTable): each cell "assigned /
 *                 needed", in the warning colour when people are missing or a
 *                 shift has an alert. A tap opens that day of the schedule
 *                 (ScheduleScreen) focused on the shift, for editing and
 *                 assigning. "Publish to employees" sits in the dock.
 */
import { createPortal } from "react-dom";
import { useState } from "react";
import { useI18n } from "@/i18n";
import { ChevronIcon } from "@/components/icons";
import type { WeekChoice } from "../nav";
import { availabilityFor, compareShifts, scheduleAlerts, shiftStaffing, weekdayOfIso } from "../schedule";
import { addDays, dateOf, formatDayMonth, formatWeekRange, isoDate, weekdayLong } from "../time";
import { useShiftSchedule } from "@/lib/query/useShiftSchedule";
import { useShiftTemplates } from "@/lib/query/useShiftTemplates";
import { sortPositions, useShiftPositions } from "@/lib/query/useShiftPositions";
import { useWeekOverview } from "@/lib/query/useShiftAvailability";
import { useThisWeek } from "./WeekSwitch";
import { JoinBanner } from "./JoinBanner";
import { EmptyCard, SKELETON, ToolHeader } from "./shared";
import { WeekTable } from "./WeekTable";
import {
  AlertsSheet,
  NeedsWarning,
  NoSchedule,
  PublishButton,
  resolveWeek,
  usePeopleIndex,
  weekName,
} from "./ScheduleScreen";

export function WeekBoardScreen({
  orgId,
  week,
  onWeekChange,
  onOpenDay,
  onOpenTemplate,
  dock,
}: {
  orgId: string;
  week: WeekChoice;
  onWeekChange: (next: WeekChoice) => void;
  /** A cell (or an alert) → that day of the schedule, focused on a shift. */
  onOpenDay: (weekStart: string, weekday: number, shiftId?: string, edit?: boolean) => void;
  /** A regular shift's own screen (where its need is set). */
  onOpenTemplate: (templateId: string) => void;
  dock: HTMLElement | null;
}) {
  const { t, locale } = useI18n();
  const thisWeek = useThisWeek();
  const weekKey = resolveWeek(week, thisWeek);
  const scheduleQ = useShiftSchedule(weekKey);
  const templatesQ = useShiftTemplates();
  const positionsQ = useShiftPositions();
  const { overview } = useWeekOverview(weekKey);
  const { people } = usePeopleIndex(weekKey);
  const [alertsOpen, setAlertsOpen] = useState(false);

  const bundle = scheduleQ.bundle;
  const loading = weekKey === null || scheduleQ.isLoading || templatesQ.isLoading || positionsQ.isLoading;
  const failed = (scheduleQ.isError && !bundle) || templatesQ.isError || positionsQ.isError;
  const status = bundle?.schedule?.status ?? null;
  const order = sortPositions(positionsQ.positions, locale).map((p) => p.id);
  const nameOf = new Map(positionsQ.positions.map((p) => [p.id, p.name]));

  // The same alerts as the day view: from the availability alone, once loaded.
  const alerts =
    bundle && overview
      ? scheduleAlerts(
          bundle.shifts,
          bundle.requirements,
          bundle.assignments,
          (employeeId, templateId) => availabilityFor(employeeId, templateId, overview.submissions, overview.marks),
          order,
        )
      : [];
  const alertShifts = new Set(alerts.map((a) => a.shiftId));
  // Shifts whose need was never set can't be assigned — the first one in the
  // week opens on its ✎ sheet.
  // Past weeks are done — no nagging there.
  const noNeed = bundle && weekKey !== null && thisWeek !== null && weekKey >= thisWeek
    ? bundle.shifts
        .filter((s) => !bundle.requirements.some((r) => r.scheduleShiftId === s.id && r.requiredCount > 0))
        .sort(compareShifts)
    : [];

  const page = (delta: number) => {
    if (!weekKey) return;
    const next = isoDate(addDays(dateOf(weekKey), 7 * delta));
    onWeekChange(next === thisWeek ? null : next);
  };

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

      {/* Week paging: ‹ earlier · the week · later › (arrows follow the reading direction). */}
      <div className="flex items-center gap-xs">
        <PageButton label={t("shifts.prevWeek")} onClick={() => page(-1)} back disabled={!weekKey} />
        <div aria-live="polite" className="flex min-w-0 flex-1 flex-col items-center">
          {weekKey ? (
            <>
              <span className="type-label text-ink">{weekName(weekKey, thisWeek, t, locale)}</span>
              <span className="type-caption text-muted">{formatWeekRange(dateOf(weekKey), locale)}</span>
            </>
          ) : (
            <span className={`h-8 w-32 ${SKELETON}`} aria-hidden="true" />
          )}
        </div>
        <PageButton label={t("shifts.nextWeekAria")} onClick={() => page(1)} disabled={!weekKey} />
      </div>
      {weekKey && weekKey !== thisWeek && thisWeek ? (
        <button
          type="button"
          onClick={() => onWeekChange(null)}
          className="min-h-11 self-center rounded-pill px-sm type-caption text-app-coral interactive"
        >
          {t("shifts.backToThisWeek")}
        </button>
      ) : null}

      {failed ? (
        <EmptyCard titleKey="shifts.loadFailed" />
      ) : loading || !bundle || weekKey === null ? (
        <span className={`h-48 ${SKELETON}`} aria-hidden="true" />
      ) : bundle.schedule === null || bundle.shifts.length === 0 ? (
        <>
          <NoSchedule
            key={`${weekKey}|${bundle.schedule ? "empty" : "none"}`}
            weekKey={weekKey}
            hasTemplates={templatesQ.templates.length > 0}
            empty={bundle.schedule !== null}
            onOpenTemplate={onOpenTemplate}
          />
          {/* An existing schedule with no shifts: its days stay reachable (one-offs). */}
          {bundle.schedule !== null ? (
            <button
              type="button"
              onClick={() => onOpenDay(weekKey, 0)}
              className="flex min-h-11 items-center justify-center self-center rounded-pill bg-card px-md type-label text-app-coral interactive motion-safe:active:scale-[0.97]"
            >
              {t("shifts.addOneOff")}
            </button>
          ) : null}
        </>
      ) : (
        <>
          {status === "published" ? (
            <p className="rounded-md bg-app-coral/10 px-sm py-xs type-label text-app-coral">
              {t("shifts.publishedBanner")}
            </p>
          ) : null}
          {noNeed.length > 0 ? (
            <NeedsWarning
              onFix={() => onOpenDay(weekKey, weekdayOfIso(noNeed[0]!.date), noNeed[0]!.id, true)}
            />
          ) : null}
          {alerts.length > 0 ? (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setAlertsOpen(true)}
              className="flex min-h-11 items-center gap-xs self-start rounded-pill bg-danger/10 px-md type-label text-danger interactive motion-safe:active:scale-[0.97]"
            >
              <span aria-hidden="true">⚠</span>
              {alerts.length === 1
                ? t("shifts.alertsSummaryOne")
                : t("shifts.alertsSummary").replace("{n}", String(alerts.length))}
            </button>
          ) : null}

          <WeekTable
            weekStart={weekKey}
            shifts={bundle.shifts}
            caption={t("shifts.scheduleTitle")}
            onDay={(weekday) => onOpenDay(weekKey, weekday)}
            renderCell={({ shifts: here, date, weekday, name }) => {
              // Per position: extra people in one never cover a gap in another.
              let needed = 0;
              let assigned = 0;
              let short = 0;
              for (const s of here)
                for (const p of shiftStaffing(s.id, bundle.requirements, bundle.assignments, order)) {
                  needed += p.required;
                  assigned += p.assigned;
                  short += p.missing;
                }
              const missing = short > 0;
              const alert = here.some((s) => alertShifts.has(s.id));
              const warn = missing || alert;
              const count = needed > 0 ? `${assigned}/${needed}` : `${assigned}/–`;
              const label = `${weekdayLong(weekday, locale)} ${formatDayMonth(dateOf(date), locale)} · ${name} · ${
                needed > 0
                  ? t("shifts.assignedOfNeededAria")
                      .replace("{x}", String(assigned))
                      .replace("{y}", String(needed))
                  : t("shifts.noRequirementForShift")
              }${missing ? ` · ${t("shifts.missingMany").replace("{n}", String(short))}` : ""}${alert ? ` · ${t("shifts.dayHasAlerts")}` : ""}`;
              return (
                <button
                  type="button"
                  aria-label={label}
                  onClick={() => onOpenDay(weekKey, weekday, here[0]!.id)}
                  className={`flex h-12 w-full items-center justify-center rounded-md px-px type-label interactive ${
                    warn ? "bg-danger/10 text-danger" : needed === 0 ? "bg-screen text-muted" : "bg-screen text-ink"
                  }`}
                >
                  <span dir="ltr">{count}</span>
                </button>
              );
            }}
          />

          {alertsOpen ? (
            <AlertsSheet
              alerts={alerts}
              bundle={bundle}
              nameOf={nameOf}
              people={people}
              onPick={(alert) => {
                setAlertsOpen(false);
                onOpenDay(weekKey, weekdayOfIso(alert.date), alert.shiftId);
              }}
              onClose={() => setAlertsOpen(false)}
            />
          ) : null}
          {status === "draft" && dock
            ? createPortal(
                <PublishButton key={weekKey} weekKey={weekKey} alertCount={alerts.length} ready={overview !== null} />,
                dock,
              )
            : null}
        </>
      )}
    </>
  );
}

function PageButton({
  label,
  onClick,
  back = false,
  disabled,
}: {
  label: string;
  onClick: () => void;
  /** Points "back" in the reading direction (earlier weeks). */
  back?: boolean;
  disabled: boolean;
}) {
  const { dir } = useI18n();
  // Unflipped, ChevronIcon points left (ToolHeader's "back" flips it in RTL):
  // "back" points to the reading start, "forward" to the reading end.
  const flip = (dir === "rtl") === back;
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-card text-ink interactive motion-safe:active:scale-[0.97] disabled:opacity-60"
    >
      <ChevronIcon style={{ transform: flip ? "scaleX(-1)" : undefined }} />
    </button>
  );
}
