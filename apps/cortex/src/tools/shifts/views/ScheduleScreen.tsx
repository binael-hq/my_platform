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
 * Part 3: ✎ on a card opens its sheet (this week only: how many of each
 * position, name and hours, delete), and "+ One-off shift for this day".
 * Part 4: every position row shows who is on it (★ prefer, ✕ can't in red)
 * and "+ Assign" (AssignSheet); a tap on a chip opens AssignmentSheet.
 * Part 5: the two NON-blocking alerts (scheduleAlerts — "missing people" and
 * "assigned despite can't"): "⚠ X alerts this week" at the top (a tap lists
 * them and jumps to the shift), a dot on the day strip. "Publish to
 * employees" sits in FullScreen's dock above the bar (a portal); with alerts
 * it asks "There are X alerts. Publish anyway?". Once published: "Published.
 * Changes show to employees at once" (no back-to-draft in the pilot).
 * Manager only (FullScreen); RLS needs shifts.manage for every write, and a
 * draft is unreadable to anyone else.
 */
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n, type MessageKey } from "@/i18n";
import { runIntentAction } from "@/cortex/actions";
import type { ScheduleBundle } from "../logic";
import type { WeekChoice } from "../nav";
import {
  addDays,
  dateOf,
  formatDayMonth,
  formatHours,
  formatWeekRange,
  isOvernight,
  isoDate,
  weekdayLong,
  weekdayNarrow,
} from "../time";
import { weekStatus } from "../deadline";
import {
  compareShifts,
  isChangedThisWeek,
  isOneOff,
  isRealIsoDay,
  scheduleAlerts,
  shiftStaffing,
  weekDates,
  weekdayOfIso,
  type ScheduleAlert,
  type Schedule,
  type ScheduleShift,
} from "../schedule";
import { memberName, visibleEmployees } from "../people";
import { availabilityFor } from "../schedule";
import { useShiftEmployeePositions } from "@/lib/query/useShiftsStaff";
import {
  AssignSheet,
  AssignmentSheet,
  AvailabilityMark,
  type PeopleIndex,
} from "./ScheduleAssignSheets";
import { whatsappLink } from "@/lib/israeli-phone";
import { loginPathWithNext } from "@/lib/post-auth-next";
import { useClockFormat } from "../clockFormat";
import { SCHEDULE_POSITIONS_KEY, scheduleKey, useShiftSchedule } from "@/lib/query/useShiftSchedule";
import { SHIFT_TEMPLATES_KEY, useShiftRequirements, useShiftTemplates } from "@/lib/query/useShiftTemplates";
import { sortPositions, useShiftPositions } from "@/lib/query/useShiftPositions";
import { useOrgMembers, useShiftEmployees } from "@/lib/query/useShiftsStaff";
import { useWeekOverview } from "@/lib/query/useShiftAvailability";
import { StatusLine } from "./WeekSettingsSheet";
import { useThisWeek } from "./WeekSwitch";
import { JoinBanner } from "./JoinBanner";
import {
  BottomSheet,
  Dialog,
  EmptyCard,
  SKELETON,
  ToolHeader,
  WriteErrorBanner,
  useMounted,
  type WriteErrorCode,
} from "./shared";
import { AddOneOffSheet, EditScheduleShiftSheet } from "./ScheduleShiftSheets";
import { ComposeIcon, PlusIcon } from "@/components/icons";

export function ScheduleScreen({
  orgId,
  week,
  day,
  onDayChange,
  focus,
  edit,
  dock,
  onOpenTemplate,
}: {
  orgId: string;
  /** Any week (its Sunday) — opened from the board, which does the paging. */
  week: WeekChoice;
  /** The weekday shown (0 = Sunday) from the URL; null = today / Sunday. */
  day: number | null;
  onDayChange: (weekday: number) => void;
  /** A shift to scroll to (a board cell); with `edit`, its ✎ sheet opens. */
  focus: string | null;
  edit: boolean;
  /** FullScreen's slot above the bar ("Publish to employees"). */
  dock: HTMLElement | null;
  /** A regular shift's own screen (where its need is set). */
  onOpenTemplate: (templateId: string) => void;
}) {
  const { t, locale } = useI18n();
  const thisWeek = useThisWeek();
  const weekKey = resolveWeek(week, thisWeek);

  const scheduleQ = useShiftSchedule(weekKey);
  const templatesQ = useShiftTemplates();
  const positionsQ = useShiftPositions();

  const loading = weekKey === null || scheduleQ.isLoading || templatesQ.isLoading || positionsQ.isLoading;
  const bundle = scheduleQ.bundle;
  // A failed background refetch (e.g. after a failed write) keeps the week on
  // screen; the error card is only for "nothing to show".
  const failed =
    (scheduleQ.isError && !bundle) || templatesQ.isError || positionsQ.isError;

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
      {weekKey ? (
        <p className="type-label text-muted">
          {weekName(weekKey, thisWeek, t, locale)} · {formatWeekRange(dateOf(weekKey), locale)}
        </p>
      ) : null}

      {failed ? (
        <EmptyCard titleKey="shifts.loadFailed" />
      ) : loading || !bundle || weekKey === null ? (
        <ul className="flex flex-col gap-xs" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className={`h-28 ${SKELETON}`} />
          ))}
        </ul>
      ) : bundle.schedule === null ? (
        // Keyed by week: a "creating…" or an error never carries to another week.
        <NoSchedule
          key={weekKey}
          weekKey={weekKey}
          hasTemplates={templatesQ.templates.length > 0}
          onOpenTemplate={onOpenTemplate}
        />
      ) : (
        <>
          {/* A schedule with NO shifts (emptied by the manager, or a create
              that failed half-way): still a schedule — the days and "+ one-off"
              stay — with an explicit "fill from the regular shifts". */}
          {bundle.shifts.length === 0 ? (
            <NoSchedule
              key={`${weekKey}|empty`}
              weekKey={weekKey}
              hasTemplates={templatesQ.templates.length > 0}
              empty
              onOpenTemplate={onOpenTemplate}
            />
          ) : null}
        <ScheduleDays
          key={weekKey}
          focus={focus}
          edit={edit}
          weekKey={weekKey}
          thisWeek={thisWeek}
          schedule={bundle.schedule}
          bundle={bundle}
          day={day}
          onDayChange={onDayChange}
          positions={positionsQ.positions}
          dock={dock}
        />
        </>
      )}
    </>
  );
}

/** The week in the URL if it is a real Sunday, else this week (null before
 * hydration). Any week — past ones too: the board pages through them. */
export function resolveWeek(week: WeekChoice, thisWeek: string | null): string | null {
  if (thisWeek === null) return null;
  if (week === "next") return isoDate(addDays(dateOf(thisWeek), 7));
  if (week && isRealIsoDay(week) && weekdayOfIso(week) === 0) return week;
  return thisWeek;
}

/** "This week" / "Next week" / "Last week" / "Week of 3.1". */
export function weekName(
  weekKey: string,
  thisWeek: string | null,
  t: (key: MessageKey) => string,
  locale: string,
): string {
  if (thisWeek) {
    if (weekKey === thisWeek) return t("shifts.thisWeek");
    if (weekKey === isoDate(addDays(dateOf(thisWeek), 7))) return t("shifts.nextWeek");
    if (weekKey === isoDate(addDays(dateOf(thisWeek), -7))) return t("shifts.lastWeek");
  }
  return t("shifts.weekFrom").replace("{date}", formatDayMonth(dateOf(weekKey), locale));
}

/** No schedule for the week yet: the submission status + "create". */
export function NoSchedule({
  weekKey,
  hasTemplates,
  empty = false,
  onOpenTemplate,
}: {
  weekKey: string;
  hasTemplates: boolean;
  /** The schedule exists but has no shifts → "fill", not "create". */
  empty?: boolean;
  /** "Set the need" → that regular shift's own screen. */
  onOpenTemplate: (templateId: string) => void;
}) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const { overview } = useWeekOverview(weekKey);
  const employeesQ = useShiftEmployees();
  const membersQ = useOrgMembers();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<WriteErrorCode | null>(null);
  // Regular shifts with no need set: the schedule copies them as "can't assign".
  const { templates } = useShiftTemplates();
  const requirementsQ = useShiftRequirements();
  const withNeed = new Set(requirementsQ.requirements.filter((r) => r.requiredCount > 0).map((r) => r.templateId));
  const noNeed = requirementsQ.data
    ? [...templates]
        .filter((tpl) => !withNeed.has(tpl.id))
        .sort(
          (a, b) =>
            a.weekday - b.weekday || a.startTime.localeCompare(b.startTime) || a.name.localeCompare(b.name, locale),
        )
    : [];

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
      {!empty && status && submitted !== null ? (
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
      {hasTemplates && noNeed.length > 0 ? (
        <NeedsWarning onFix={() => onOpenTemplate(noNeed[0]!.id)} />
      ) : null}
      {hasTemplates ? (
        <div className="flex flex-col items-center gap-sm rounded-lg bg-card px-lg py-xl text-center">
          <p className="type-heading text-ink">
            {t(empty ? "shifts.emptyScheduleTitle" : "shifts.noScheduleTitle")}
          </p>
          <button
            type="button"
            disabled={creating}
            onClick={() => void create()}
            className="min-h-11 rounded-pill bg-app-coral px-lg type-label text-on-fill interactive motion-safe:active:scale-[0.97] disabled:opacity-60"
          >
            {t(
              creating
                ? "shifts.creatingSchedule"
                : empty
                  ? "shifts.fillFromTemplates"
                  : "shifts.createSchedule",
            )}
          </button>
          <p className="max-w-[32ch] type-caption text-muted">{t("shifts.scheduleCopyNote")}</p>
        </div>
      ) : (
        <EmptyCard titleKey="shifts.noTemplatesForScheduleTitle" hintKey="shifts.noTemplatesForScheduleHint" />
      )}
    </>
  );
}

/** "Published" + "Send to employees on WhatsApp" (pilot, instead of in-app
 * notifications, which wait for a shared notifications layer): a ready text
 * with a link to "My schedule" on that week — the manager picks the group or
 * people in WhatsApp, as the orders tool does for a supplier. Stays after
 * publishing, so it can be sent again after changes. */
export function PublishedBanner({ weekKey }: { weekKey: string }) {
  const { t, locale } = useI18n();
  const thisWeek = useThisWeek();
  // "My schedule" shows this week and next only — a link to another week would
  // land the employee on this week.
  const canSend =
    thisWeek !== null && (weekKey === thisWeek || weekKey === isoDate(addDays(dateOf(thisWeek), 7)));
  const send = () => {
    // Through /login?next= (ARCHITECTURE.md #53): signed in → straight there;
    // signed out (WhatsApp often opens a plain browser) → log in, then there.
    const link = `${window.location.origin}${loginPathWithNext(`/tools/shifts?week=${weekKey}`)}`;
    const text = t("shifts.scheduleWhatsAppMessage")
      .replace("{date}", formatDayMonth(dateOf(weekKey), locale))
      .replace("{link}", link);
    window.open(whatsappLink(text), "_blank", "noopener,noreferrer");
  };
  return (
    <div className="flex flex-col gap-xs rounded-md bg-app-coral/10 px-sm py-xs">
      <p className="type-label text-app-coral">{t("shifts.publishedBanner")}</p>
      {canSend ? (
        <button
          type="button"
          onClick={send}
          className="flex min-h-11 items-center justify-center self-start rounded-pill bg-app-green px-md type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
        >
          {t("shifts.sendScheduleWhatsApp")}
        </button>
      ) : null}
    </div>
  );
}

/** "Some shifts have no need set" + a direct way to set it (stage 3). */
export function NeedsWarning({ onFix }: { onFix: () => void }) {
  const { t } = useI18n();
  const textId = useId();
  return (
    <div className="flex items-center justify-between gap-sm rounded-md bg-danger/10 px-sm py-xs">
      <p id={textId} className="type-label text-danger">
        {t("shifts.needsMissingWarning")}
      </p>
      <button
        type="button"
        aria-describedby={textId}
        onClick={onFix}
        className="min-h-11 shrink-0 rounded-pill bg-card px-md type-label text-danger interactive motion-safe:active:scale-[0.97]"
      >
        {t("shifts.setNeedsNow")}
      </button>
    </div>
  );
}

/** A schedule: the day strip + the chosen day's shift cards. */
function ScheduleDays({
  focus,
  edit,
  weekKey,
  thisWeek,
  schedule,
  bundle,
  day,
  onDayChange,
  positions,
  dock,
}: {
  weekKey: string;
  thisWeek: string | null;
  schedule: Schedule;
  bundle: ScheduleBundle;
  day: number | null;
  onDayChange: (weekday: number) => void;
  positions: Parameters<typeof sortPositions>[0];
  dock: HTMLElement | null;
  focus: string | null;
  edit: boolean;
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
  const dayLabel = `${weekdayLong(selected, locale)} ${formatDayMonth(dateOf(selectedDate), locale)}`;
  // Opened from a board cell: scroll to that shift; "set the need" opens its ✎.
  const [editingId, setEditingId] = useState<string | null>(edit ? focus : null);
  const [addingOneOff, setAddingOneOff] = useState(false);
  const [assigning, setAssigning] = useState<{ shiftId: string; positionId: string } | null>(null);
  const [openAssignmentId, setOpenAssignmentId] = useState<string | null>(null);
  const { people, failed: peopleFailed, retry: retryPeople } = usePeopleIndex(weekKey);
  const assigningShift = assigning ? bundle.shifts.find((s) => s.id === assigning.shiftId) : undefined;
  const openAssignment = openAssignmentId
    ? bundle.assignments.find((a) => a.id === openAssignmentId)
    : undefined;
  const openAssignmentShift = openAssignment
    ? bundle.shifts.find((s) => s.id === openAssignment.scheduleShiftId)
    : undefined;
  // The sheet follows the cache: a shift deleted elsewhere closes it.
  const editing = editingId ? (bundle.shifts.find((s) => s.id === editingId) ?? null) : null;

  // The two alerts, from the schedule + the week's availability alone (not
  // the names: a failed members load must not hide a "can't"). Until the
  // availability is in, no alerts are shown and publishing waits — a partial
  // count could skip the "publish anyway?" question.
  const { overview } = useWeekOverview(weekKey);
  const alerts = overview
    ? scheduleAlerts(
        bundle.shifts,
        bundle.requirements,
        bundle.assignments,
        (employeeId, templateId) =>
          availabilityFor(employeeId, templateId, overview.submissions, overview.marks),
        order,
      )
    : [];
  const alertDates = new Set(alerts.map((a) => a.date));
  const [alertsOpen, setAlertsOpen] = useState(false);
  // A tap on an alert: show its day, then bring its card into view.
  // (A ref, checked after every render: the day switch goes through the URL,
  // so the card appears a render or two later.)
  const jumpTo = useRef<string | null>(focus);
  useEffect(() => {
    const id = jumpTo.current;
    if (!id) return;
    if (!bundle.shifts.some((s) => s.id === id)) {
      jumpTo.current = null; // deleted elsewhere meanwhile
      return;
    }
    const card = document.getElementById(`schedule-shift-${id}`);
    if (!card) return;
    jumpTo.current = null;
    scrollCardIntoView(card);
  });

  return (
    <>
      {schedule.status === "published" ? <PublishedBanner weekKey={weekKey} /> : null}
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

      {peopleFailed ? (
        <p role="alert" className="flex items-center gap-sm rounded-md bg-danger/10 px-sm py-xs">
          <span className="min-w-0 flex-1 type-label text-danger">{t("shifts.peopleLoadFailed")}</span>
          <button
            type="button"
            onClick={retryPeople}
            className="min-h-9 shrink-0 rounded-pill bg-card px-sm type-label text-ink interactive motion-safe:active:scale-[0.97]"
          >
            {t("shifts.retry")}
          </button>
        </p>
      ) : null}
      <div role="tablist" aria-label={t("shifts.daysLabel")} className="grid grid-cols-7 gap-2xs">
        {dates.map((iso, wd) => {
          const active = wd === selected;
          const hasAlert = alertDates.has(iso);
          return (
            <button
              key={iso}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={`${weekdayLong(wd, locale)} ${formatDayMonth(dateOf(iso), locale)}${
                hasAlert ? ` · ${t("shifts.dayHasAlerts")}` : ""
              }`}
              onClick={() => {
                setEditingId(null);
                onDayChange(wd);
              }}
              className={`relative flex h-12 flex-col items-center justify-center rounded-lg interactive motion-safe:active:scale-[0.97] ${
                active ? "bg-app-coral text-on-fill" : "bg-card text-ink"
              }`}
            >
              {hasAlert ? (
                <span
                  aria-hidden="true"
                  className={`absolute end-1 top-1 h-2 w-2 rounded-full ${active ? "bg-on-fill" : "bg-danger"}`}
                />
              ) : null}
              <span className="type-label">{weekdayNarrow(wd, locale)}</span>
              <span className={`type-caption ${active ? "text-on-fill" : "text-muted"}`}>
                {dateOf(iso).getDate()}
              </span>
            </button>
          );
        })}
      </div>

      <h2 className="type-label text-ink">{dayLabel}</h2>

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
              people={people}
              onEdit={() => setEditingId(s.id)}
              onAssign={(positionId) => setAssigning({ shiftId: s.id, positionId })}
              onOpenAssignment={(id) => setOpenAssignmentId(id)}
            />
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={() => setAddingOneOff(true)}
        className="flex min-h-11 items-center justify-center gap-xs rounded-lg border border-dashed border-hairline type-label text-app-coral interactive motion-safe:active:scale-[0.97]"
      >
        <PlusIcon width={16} height={16} aria-hidden />
        {t("shifts.addOneOff")}
      </button>

      {editing ? (
        <EditScheduleShiftSheet
          key={editing.id}
          weekKey={weekKey}
          shift={editing}
          bundle={bundle}
          dayShifts={dayShifts}
          positions={sorted}
          onClose={() => setEditingId(null)}
        />
      ) : null}
      {assigning && assigningShift && people ? (
        <AssignSheet
          key={`${assigning.shiftId}|${assigning.positionId}`}
          weekKey={weekKey}
          shift={assigningShift}
          positionId={assigning.positionId}
          positionName={nameOf.get(assigning.positionId) ?? t("shifts.unknownPosition")}
          dayLabel={dayLabel}
          bundle={bundle}
          people={people}
          onClose={() => setAssigning(null)}
        />
      ) : null}
      {openAssignment && openAssignmentShift && people ? (
        <AssignmentSheet
          key={openAssignment.id}
          weekKey={weekKey}
          assignment={openAssignment}
          shift={openAssignmentShift}
          positions={sorted}
          people={people}
          onClose={() => setOpenAssignmentId(null)}
        />
      ) : null}
      {alertsOpen ? (
        <AlertsSheet
          alerts={alerts}
          bundle={bundle}
          nameOf={nameOf}
          people={people}
          onPick={(alert) => {
            setAlertsOpen(false);
            setEditingId(null);
            onDayChange(weekdayOfIso(alert.date));
            jumpTo.current = alert.shiftId;
          }}
          onClose={() => setAlertsOpen(false)}
        />
      ) : null}
      {schedule.status === "draft" && bundle.shifts.length > 0 && dock
        ? createPortal(
            <PublishButton
              weekKey={weekKey}
              alertCount={alerts.length}
              ready={overview !== null}
            />,
            dock,
          )
        : null}
      {addingOneOff ? (
        <AddOneOffSheet
          weekKey={weekKey}
          scheduleId={schedule.id}
          date={selectedDate}
          dateLabel={dayLabel}
          dayShifts={dayShifts}
          onAdded={(id) => {
            setAddingOneOff(false);
            setEditingId(id);
          }}
          onClose={() => setAddingOneOff(false)}
        />
      ) : null}
    </>
  );
}

/** Centre a card in its OWN scroll area only. (`scrollIntoView` also scrolls
 * every ancestor, including the shell's non-scrolling frame — that shifted the
 * whole app and exposed the assistant panel.) */
function scrollCardIntoView(card: HTMLElement) {
  let box = card.parentElement;
  while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  if (!box) return;
  const top = card.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  box.scrollTo({ top: Math.max(0, top - (box.clientHeight - card.offsetHeight) / 2) });
}

/** "⚠ X alerts": each one names the day and shift; a tap jumps there. */
export function AlertsSheet({
  alerts,
  bundle,
  nameOf,
  people,
  onPick,
  onClose,
}: {
  alerts: ScheduleAlert[];
  bundle: ScheduleBundle;
  nameOf: Map<string, string>;
  people: PeopleIndex | null;
  onPick: (alert: ScheduleAlert) => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const shiftOf = new Map(bundle.shifts.map((s) => [s.id, s]));
  return (
    <BottomSheet title={t("shifts.alertsTitle")} onClose={onClose}>
      <ul className="flex flex-col divide-y divide-hairline">
        {alerts.map((alert) => {
          const shift = shiftOf.get(alert.shiftId);
          const where = `${weekdayLong(weekdayOfIso(alert.date), locale)} ${formatDayMonth(
            dateOf(alert.date),
            locale,
          )} · ${shift?.name ?? ""}`;
          const position = nameOf.get(alert.positionId) ?? t("shifts.unknownPosition");
          const what =
            alert.kind === "missing"
              ? `${position} · ${
                  alert.missing === 1
                    ? t("shifts.missingOne")
                    : t("shifts.missingMany").replace("{n}", String(alert.missing))
                }`
              : `${people?.name(alert.employeeId) ?? "…"} · ${t("shifts.assignedDespiteCannot")}`;
          return (
            <li key={alert.kind === "missing" ? `m${alert.shiftId}${alert.positionId}` : `c${alert.assignmentId}`}>
              <button
                type="button"
                onClick={() => onPick(alert)}
                className="flex w-full items-start gap-sm py-sm text-start interactive"
              >
                <span aria-hidden="true" className="type-label text-danger">
                  {alert.kind === "missing" ? "⚠" : "✕"}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="type-body text-ink">{what}</span>
                  <span className="type-caption text-muted">{where}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </BottomSheet>
  );
}

/** "Publish to employees" — above the bar. With alerts it asks first. */
export function PublishButton({
  weekKey,
  alertCount,
  ready,
}: {
  weekKey: string;
  alertCount: number;
  /** The week's availability has loaded — the alert count is final. */
  ready: boolean;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const [confirming, setConfirming] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<WriteErrorCode | null>(null);

  async function publish() {
    if (publishing) return;
    setPublishing(true);
    setError(null);
    try {
      const res = await runIntentAction("shifts.publish_schedule", { weekStart: weekKey });
      if (res.ok) {
        queryClient.setQueryData<ScheduleBundle>(scheduleKey(weekKey), res.data as ScheduleBundle);
        if (mounted.current) setConfirming(false);
      } else {
        void queryClient.invalidateQueries({ queryKey: scheduleKey(weekKey) });
        if (mounted.current) {
          setConfirming(false);
          setError(res.code);
        }
      }
    } finally {
      if (mounted.current) setPublishing(false);
    }
  }

  return (
    <>
      {error ? (
        <div className="w-full max-w-sm">
          <WriteErrorBanner code={error} />
        </div>
      ) : null}
      <button
        type="button"
        disabled={publishing || !ready}
        onClick={() => (alertCount > 0 ? setConfirming(true) : void publish())}
        className="min-h-11 rounded-pill bg-app-coral px-lg type-label text-on-fill shadow-lifted interactive motion-safe:active:scale-[0.97] disabled:text-on-fill/60"
      >
        {t(publishing ? "shifts.publishing" : ready ? "shifts.publishToEmployees" : "shifts.publishWaiting")}
      </button>
      {/* PORTALLED to <body>: inside the dock (sticky z-40) the scrim would sit
          under the app's tab bar (shopping's bar does the same). */}
      {confirming && typeof document !== "undefined"
        ? createPortal(
        <Dialog
          title={
            alertCount === 1
              ? t("shifts.publishConfirmOne")
              : t("shifts.publishConfirm").replace("{n}", String(alertCount))
          }
          onClose={() => {
            if (!publishing) setConfirming(false);
          }}
        >
          <p className="type-body text-muted">{t("shifts.publishConfirmHint")}</p>
          <div className="flex gap-sm pt-xs">
            <button
              type="button"
              disabled={publishing}
              onClick={() => void publish()}
              className="flex-1 rounded-md bg-app-coral py-sm type-label text-on-fill interactive motion-safe:active:scale-[0.97] disabled:opacity-60"
            >
              {t(publishing ? "shifts.publishing" : "shifts.publishAnyway")}
            </button>
            <button
              type="button"
              autoFocus
              disabled={publishing}
              onClick={() => setConfirming(false)}
              className="flex-1 rounded-md bg-hairline py-sm type-label text-ink interactive motion-safe:active:scale-[0.97]"
            >
              {t("shifts.cancel")}
            </button>
          </div>
        </Dialog>,
            document.body,
          )
        : null}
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
  people,
  onEdit,
  onAssign,
  onOpenAssignment,
}: {
  shift: ScheduleShift;
  bundle: ScheduleBundle;
  oneOff: boolean;
  changed: boolean;
  order: string[];
  nameOf: Map<string, string>;
  /** null while the employees / availability are still loading. */
  people: PeopleIndex | null;
  onEdit: () => void;
  onAssign: (positionId: string) => void;
  onOpenAssignment: (assignmentId: string) => void;
}) {
  const { t, locale } = useI18n();
  const [clockFormat] = useClockFormat(locale);
  const staffing = shiftStaffing(shift.id, bundle.requirements, bundle.assignments, order);
  const needed = staffing.reduce((sum, p) => sum + p.required, 0);
  const assigned = staffing.reduce((sum, p) => sum + p.assigned, 0);
  const missing = staffing.reduce((sum, p) => sum + p.missing, 0);

  return (
    <li id={`schedule-shift-${shift.id}`} className="flex flex-col gap-sm rounded-lg bg-card p-md">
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
        <div className="flex shrink-0 items-center gap-xs">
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
          <button
            type="button"
            aria-label={t("shifts.editForThisWeek").replace("{name}", shift.name)}
            aria-haspopup="dialog"
            onClick={onEdit}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-hairline text-muted interactive motion-safe:active:scale-[0.97]"
          >
            <ComposeIcon width={16} height={16} />
          </button>
        </div>
      </div>

      {staffing.length > 0 ? (
        <ul className="flex flex-col divide-y divide-hairline">
          {staffing.map((p) => {
            const positionName = nameOf.get(p.positionId) ?? t("shifts.unknownPosition");
            const here = bundle.assignments.filter(
              (a) => a.scheduleShiftId === shift.id && a.positionId === p.positionId,
            );
            return (
              <li key={p.positionId} className="flex flex-col gap-xs py-xs">
                <div className="flex items-center gap-sm">
                  <span className="min-w-0 flex-1 truncate type-body text-ink">{positionName}</span>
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
                </div>
                <div className="flex flex-wrap items-center gap-xs">
                  {here.map((a) => {
                    const name = people?.name(a.employeeId) ?? "…";
                    const availability = people?.availability(a.employeeId, shift.templateId) ?? "unknown";
                    const left = people?.left(a.employeeId) ?? false;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        aria-haspopup="dialog"
                        onClick={() => onOpenAssignment(a.id)}
                        className={`flex min-h-9 max-w-full items-center gap-2xs rounded-pill px-sm type-label interactive motion-safe:active:scale-[0.97] ${
                          availability === "cannot" ? "bg-danger/10 text-danger" : "bg-hairline text-ink"
                        }`}
                      >
                        <AvailabilityMark value={availability} />
                        <span className="truncate">{name}</span>
                        {left ? <span className="type-caption text-muted">{t("shifts.leftMark")}</span> : null}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={t("shifts.assignTo").replace("{position}", positionName)}
                    onClick={() => onAssign(p.positionId)}
                    disabled={people === null}
                    className={`flex min-h-9 items-center gap-2xs rounded-pill border border-dashed px-sm type-label interactive motion-safe:active:scale-[0.97] disabled:opacity-60 ${
                      // Full: still allowed (more than needed), just quieter.
                      p.missing > 0 ? "border-app-coral/50 text-app-coral" : "border-hairline text-muted"
                    }`}
                  >
                    <PlusIcon width={14} height={14} aria-hidden />
                    {t("shifts.assign")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {/* Same rule as the board's warning: no need of any position > 0. */}
      {needed === 0 ? (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={onEdit}
          className="flex min-h-11 items-center self-start rounded-pill bg-danger/10 px-md type-label text-danger interactive motion-safe:active:scale-[0.97]"
        >
          {t("shifts.setNeedsToAssign")}
        </button>
      ) : null}
    </li>
  );
}

/** Names, availability and positions for the chips and the assign sheet.
 * Names come from the manager's member list (memberName); someone who left the
 * org is "former employee". people is null until everything has loaded;
 * failed says one of the loads gave up (retry refetches them). */
export function usePeopleIndex(weekKey: string | null): { people: PeopleIndex | null; failed: boolean; retry: () => void } {
  const { t, locale } = useI18n();
  const employeesQ = useShiftEmployees();
  const membersQ = useOrgMembers();
  const linksQ = useShiftEmployeePositions();
  const overviewQ = useWeekOverview(weekKey);
  const overview = overviewQ.overview;
  const failed = employeesQ.isError || membersQ.isError || linksQ.isError || overviewQ.isError;
  const retry = () => {
    for (const q of [employeesQ, membersQ, linksQ, overviewQ]) if (q.isError) void q.refetch();
  };
  // Data present, not isSuccess: a failed BACKGROUND refetch keeps the cached data.
  if (employeesQ.data === undefined || membersQ.data === undefined || linksQ.data === undefined || !overview)
    return { people: null, failed, retry };

  const memberOf = new Map(membersQ.members.map((m) => [m.userId, m]));
  const employeeOf = new Map(employeesQ.employees.map((e) => [e.id, e]));
  const positionsOf = new Map<string, Set<string>>();
  for (const l of linksQ.links) {
    const set = positionsOf.get(l.employeeId) ?? new Set<string>();
    set.add(l.positionId);
    positionsOf.set(l.employeeId, set);
  }
  const empty: ReadonlySet<string> = new Set();
  const people: PeopleIndex = {
    name: (id) => {
      const employee = employeeOf.get(id);
      const member = employee ? memberOf.get(employee.userId) : undefined;
      return member ? memberName(member) : t("shifts.formerEmployee");
    },
    left: (id) => employeeOf.get(id)?.leftAt != null,
    availability: (id, templateId) =>
      availabilityFor(id, templateId, overview.submissions, overview.marks),
    active: visibleEmployees(employeesQ.employees, membersQ.members, locale),
    positionsOf: (id) => positionsOf.get(id) ?? empty,
    request: (id) => {
      const s = overview.submissions.find((x) => x.employeeId === id && x.submittedAt != null);
      // "At least 0" says nothing — treated as blank.
      const min = s?.minShifts ? s.minShifts : null;
      const max = s?.maxShifts ?? null;
      return min != null || max != null ? { min, max } : null;
    },
  };
  return { people, failed, retry };
}
