"use client";

/**
 * The EMPLOYEE's "My schedule" (stage 3, part 6) — their default section
 * (decision 2). Only PUBLISHED weeks (`shifts.my_schedule`; a draft never
 * leaves the server, RLS hides it too):
 *
 *   week switch    → "This week", plus "Next week" once it is published.
 *   submission     → "Submission for <week> is open until …" + "Submit", for the
 *                    nearest open week not submitted yet (stage-2 rules,
 *                    deadline.ts). Prominent (coral, right under the header)
 *                    when this week is not published yet.
 *   grid (default) → days in columns, shifts as rows (by name, ordered by start
 *                    time; a one-off with a new name adds a row). My cells in the
 *                    tool's colour with start time + position; others show how
 *                    many people are on it; "—" = no such shift that day. A tap
 *                    shows who is on the shift (names only).
 *   list           → my shifts as cards, then the whole week by day with "me"
 *                    in bold.
 * Grid / list is a per-device choice (localStorage).
 *
 * Names come only from users(id, display_name) via the employee's own
 * connection (logic.ts mySchedule): no email; "no name" when empty; "former
 * employee" when no longer in the business.
 */
import { useCallback, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/i18n";
import type { MySchedule } from "../logic";
import { compareShifts, weekDates, weekdayOfIso } from "../schedule";
import {
  addDays,
  dateOf,
  formatDayMonth,
  formatHours,
  formatTime,
  formatWeekRange,
  isLaterThan,
  isOvernight,
  isoDate,
  weekdayLong,
  weekdayNarrow,
} from "../time";
import { effectiveDeadline } from "../deadline";
import { useClockFormat } from "../clockFormat";
import { useMySchedule } from "@/lib/query/useShiftSchedule";
import { useMyWeek, useOpenWeeks } from "@/lib/query/useShiftAvailability";
import { useThisWeek } from "./WeekSwitch";
import { EmptyCard, SKELETON, ToolHeader } from "./shared";

type ViewMode = "grid" | "list";
type Shift = MySchedule["shifts"][number];

// --- grid / list, saved on the device (same store pattern as clockFormat) ---
const VIEW_KEY = "cortex.shifts.myScheduleView";
const viewListeners = new Set<() => void>();
let viewCached: ViewMode | null | undefined;
function readView(): ViewMode | null {
  if (viewCached !== undefined) return viewCached;
  try {
    const v = window.localStorage.getItem(VIEW_KEY);
    viewCached = v === "grid" || v === "list" ? v : null;
  } catch {
    viewCached = null;
  }
  return viewCached;
}
function subscribeView(l: () => void) {
  viewListeners.add(l);
  return () => viewListeners.delete(l);
}
function useViewMode(): [ViewMode, (next: ViewMode) => void] {
  const saved = useSyncExternalStore(subscribeView, readView, () => null);
  const set = useCallback((next: ViewMode) => {
    viewCached = next;
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Storage unavailable — applies for this page view only.
    }
    for (const l of viewListeners) l();
  }, []);
  return [saved ?? "grid", set];
}

const plusWeek = (iso: string) => isoDate(addDays(dateOf(iso), 7));

/** "07:45" / "7:45" — the grid cell's start time, without AM/PM (too wide). */
function compactTime(hhmm: string, format: "24" | "12"): string {
  if (format === "24") return hhmm;
  const [h, m] = hhmm.split(":");
  return `${((Number(h) + 11) % 12) + 1}:${m}`;
}

export function MyScheduleScreen({ onGoSubmit }: { onGoSubmit: (weekStart: string) => void }) {
  const { t, locale } = useI18n();
  const thisWeek = useThisWeek();
  const nextWeek = thisWeek ? plusWeek(thisWeek) : null;
  const thisQ = useMySchedule(thisWeek);
  const nextQ = useMySchedule(nextWeek);
  const [chosen, setChosen] = useState<string | null>(null);
  const [mode, setMode] = useViewMode();

  const nextPublished = nextQ.mySchedule?.published === true;
  const selected = chosen === nextWeek && nextPublished ? nextWeek : thisWeek;
  const q = selected === nextWeek ? nextQ : thisQ;
  const data = q.mySchedule;
  const published = data?.published === true;

  return (
    <>
      <ToolHeader
        title={t("shifts.mySchedule")}
        subtitle={t("shifts.name")}
        action={published ? <ModeSwitch mode={mode} onChange={setMode} /> : undefined}
      />
      {/* Not published yet → the submission strip is the main thing: prominent. */}
      <SubmissionStrip prominent={data !== null && !published} onGoSubmit={onGoSubmit} />

      {thisWeek !== null && nextPublished ? (
        <div role="tablist" aria-label={t("shifts.weeksLabel")} className="grid grid-cols-2 gap-xs">
          {[thisWeek, nextWeek!].map((w) => {
            const active = w === selected;
            return (
              <button
                key={w}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setChosen(w)}
                className={`min-h-10 rounded-pill type-label interactive motion-safe:active:scale-[0.97] ${
                  active ? "bg-app-coral text-on-fill" : "bg-card text-ink"
                }`}
              >
                {t(w === thisWeek ? "shifts.thisWeek" : "shifts.nextWeek")}
              </button>
            );
          })}
        </div>
      ) : null}
      {selected ? (
        <p className="type-caption text-muted">{formatWeekRange(dateOf(selected), locale)}</p>
      ) : null}

      {q.isError ? (
        <EmptyCard titleKey="shifts.loadFailed" />
      ) : thisWeek === null || !data ? (
        <ul className="flex flex-col gap-xs" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className={`h-20 ${SKELETON}`} />
          ))}
        </ul>
      ) : !published ? (
        <EmptyCard titleKey="shifts.scheduleNotPublished" />
      ) : (
        <PublishedWeek key={data.weekStart} data={data} mode={mode} />
      )}
    </>
  );
}

function ModeSwitch({ mode, onChange }: { mode: ViewMode; onChange: (m: ViewMode) => void }) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t("shifts.viewMode")} className="flex rounded-pill bg-hairline p-2xs">
      {(["grid", "list"] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => onChange(m)}
          className={`min-h-9 rounded-pill px-sm type-label interactive ${
            mode === m ? "bg-card text-ink shadow-lifted" : "text-muted"
          }`}
        >
          {t(m === "grid" ? "shifts.viewGrid" : "shifts.viewList")}
        </button>
      ))}
    </div>
  );
}

// --- the submission strip --------------------------------------------------

/** The nearest open week the employee has not submitted yet (open weeks come
 * nearest first; at most two — OPEN_WEEKS_SHOWN). */
function SubmissionStrip({
  prominent,
  onGoSubmit,
}: {
  prominent: boolean;
  onGoSubmit: (weekStart: string) => void;
}) {
  const { openWeeks } = useOpenWeeks();
  const weeks = openWeeks ?? [];
  if (weeks.length === 0) return null;
  return <StripForWeek weeks={weeks} index={0} prominent={prominent} onGoSubmit={onGoSubmit} />;
}

function StripForWeek({
  weeks,
  index,
  prominent,
  onGoSubmit,
}: {
  weeks: readonly string[];
  index: number;
  prominent: boolean;
  onGoSubmit: (weekStart: string) => void;
}) {
  const { t, locale } = useI18n();
  const weekStart = weeks[index]!;
  const { myWeek } = useMyWeek(weekStart);
  if (!myWeek) return null;
  const sub = myWeek.submission;
  // Submitted and unchanged since → nothing to do here; changed after
  // submitting → still prompt ("changes not submitted", like the Home card).
  const changed = !!sub?.submittedAt && isLaterThan(sub.updatedAt, sub.submittedAt);
  if (sub?.submittedAt && !changed) {
    // Submitted → try the next open week, if any.
    return index + 1 < weeks.length ? (
      <StripForWeek weeks={weeks} index={index + 1} prominent={prominent} onGoSubmit={onGoSubmit} />
    ) : null;
  }
  // The deadline that applies to me: the week's, or my reopen when it is later.
  const deadline = effectiveDeadline(weekStart, myWeek.week);
  const reopen = myWeek.reopen ? new Date(myWeek.reopen.reopenedUntil) : null;
  const until = reopen && reopen > deadline ? reopen : deadline;
  const untilText = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(until);
  const text = t(changed ? "shifts.submissionChangedFor" : "shifts.submissionOpenFor")
    .replace("{week}", formatWeekRange(dateOf(weekStart), locale))
    .replace("{time}", untilText);
  return (
    <div
      className={`flex items-center gap-sm rounded-lg px-md ${
        prominent ? "bg-app-coral py-md text-on-fill" : "bg-card py-sm text-ink"
      }`}
    >
      <p className={`min-w-0 flex-1 ${prominent ? "type-body" : "type-label"}`}>{text}</p>
      <button
        type="button"
        onClick={() => onGoSubmit(weekStart)}
        className={`min-h-10 shrink-0 rounded-pill px-md type-label interactive motion-safe:active:scale-[0.97] ${
          prominent ? "bg-card text-app-coral" : "bg-app-coral text-on-fill"
        }`}
      >
        {t("shifts.goSubmit")}
      </button>
    </div>
  );
}

// --- a published week ------------------------------------------------------

interface WeekModel {
  data: MySchedule;
  dates: string[];
  /** Row names, ordered by their earliest start time (then name). */
  rows: string[];
  shiftsAt: (date: string, name: string) => Shift[];
  /** People on a shift, per position in display order. */
  crew: (shiftId: string) => Array<{ positionId: string; positionName: string; employeeIds: string[] }>;
  mine: (shiftId: string) => string | null;
  myShifts: Shift[];
  personName: (employeeId: string) => string;
}

function useWeekModel(data: MySchedule): WeekModel {
  const { t, locale } = useI18n();
  const dates = weekDates(data.weekStart);
  const sorted = [...data.shifts].sort(compareShifts);
  const earliest = new Map<string, string>();
  for (const s of sorted) {
    const cur = earliest.get(s.name);
    if (cur === undefined || s.startTime < cur) earliest.set(s.name, s.startTime);
  }
  const rows = [...earliest.keys()].sort(
    (a, b) => earliest.get(a)!.localeCompare(earliest.get(b)!) || a.localeCompare(b, locale),
  );
  const positions = [...data.positions].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, locale));
  const positionName = new Map(positions.map((p) => [p.id, p.name]));
  const people = new Map(data.people.map((p) => [p.employeeId, p]));
  const myPosition = new Map(
    data.assignments.filter((a) => a.employeeId === data.meId).map((a) => [a.shiftId, a.positionId]),
  );
  return {
    data,
    dates,
    rows,
    shiftsAt: (date, name) => sorted.filter((s) => s.date === date && s.name === name),
    crew: (shiftId) => {
      const here = data.assignments.filter((a) => a.shiftId === shiftId);
      const ids = [...new Set(here.map((a) => a.positionId))].sort((a, b) => {
        const ia = positions.findIndex((p) => p.id === a);
        const ib = positions.findIndex((p) => p.id === b);
        return (ia === -1 ? 1e9 : ia) - (ib === -1 ? 1e9 : ib);
      });
      return ids.map((positionId) => ({
        positionId,
        positionName: positionName.get(positionId) ?? t("shifts.unknownPosition"),
        employeeIds: here.filter((a) => a.positionId === positionId).map((a) => a.employeeId),
      }));
    },
    mine: (shiftId) => {
      const p = myPosition.get(shiftId);
      return p === undefined ? null : (positionName.get(p) ?? t("shifts.unknownPosition"));
    },
    myShifts: sorted.filter((s) => myPosition.has(s.id)),
    personName: (employeeId) => {
      const p = people.get(employeeId);
      if (!p || p.former) return t("shifts.formerEmployee");
      return p.name && p.name.trim() ? p.name : t("shifts.noName");
    },
  };
}

function PublishedWeek({ data, mode }: { data: MySchedule; mode: ViewMode }) {
  const { t, locale } = useI18n();
  const [clockFormat] = useClockFormat(locale);
  const model = useWeekModel(data);
  // "Next": my first shift that has not started yet (device time).
  const now = new Date();
  const today = isoDate(now);
  const nowHm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const next = model.myShifts.find((s) => s.date > today || (s.date === today && s.startTime >= nowHm));
  const dayShort = (iso: string) =>
    `${weekdayNarrow(weekdayOfIso(iso), locale)} ${formatDayMonth(dateOf(iso), locale)}`;

  return (
    <>
      {model.myShifts.length === 0 ? (
        <p className="type-label text-muted">{t("shifts.noShiftsForMe")}</p>
      ) : (
        <p className="type-label text-ink">
          {model.myShifts.length === 1
            ? t("shifts.myShiftsCountOne")
            : t("shifts.myShiftsCount").replace("{n}", String(model.myShifts.length))}
          {next
            ? ` · ${t("shifts.nextShift")
                .replace("{day}", dayShort(next.date))
                .replace("{time}", formatTime(next.startTime, clockFormat, locale))}`
            : ""}
        </p>
      )}
      {mode === "grid" ? <WeekGrid model={model} /> : <WeekList model={model} />}
    </>
  );
}

// --- grid --------------------------------------------------------------------

function WeekGrid({ model }: { model: WeekModel }) {
  const { t, locale } = useI18n();
  const [clockFormat] = useClockFormat(locale);
  const [open, setOpen] = useState<{ date: string; name: string } | null>(null);
  const openShifts = open ? model.shiftsAt(open.date, open.name) : [];

  if (model.rows.length === 0) return <EmptyCard titleKey="shifts.scheduleWeekEmpty" />;

  return (
    <>
      <div className="rounded-lg bg-card p-xs">
        <table className="w-full table-fixed border-separate border-spacing-0.5">
          <caption className="sr-only">{t("shifts.mySchedule")}</caption>
          <thead>
            <tr>
              <th scope="col" className="w-12">
                <span className="sr-only">{t("shifts.shiftColumn")}</span>
              </th>
              {model.dates.map((iso, wd) => (
                <th
                  key={iso}
                  scope="col"
                  abbr={weekdayLong(wd, locale)}
                  className="pb-2xs text-center type-caption font-normal text-muted"
                >
                  <span className="block type-label text-ink">{weekdayNarrow(wd, locale)}</span>
                  {dateOf(iso).getDate()}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {model.rows.map((name) => (
              <tr key={name}>
                <th scope="row" title={name} className="truncate text-start type-caption font-normal text-ink">
                  {name}
                </th>
                {model.dates.map((iso, wd) => {
                  const here = model.shiftsAt(iso, name);
                  if (here.length === 0)
                    return (
                      <td key={iso} className="h-12 text-center type-caption text-muted">
                        <span aria-hidden="true">—</span>
                        <span className="sr-only">{t("shifts.noShiftThatDay")}</span>
                      </td>
                    );
                  const mineShift = here.find((s) => model.mine(s.id) !== null);
                  const count = here.reduce((n, s) => n + model.crew(s.id).reduce((m, c) => m + c.employeeIds.length, 0), 0);
                  const isOpen = open?.date === iso && open.name === name;
                  const label = `${weekdayLong(wd, locale)} ${formatDayMonth(dateOf(iso), locale)} · ${name} · ${
                    mineShift
                      ? `${t("shifts.youAreOnShift")} · ${formatTime(mineShift.startTime, clockFormat, locale)}`
                      : count === 0
                        ? t("shifts.nobodyOnShift")
                        : count === 1
                        ? t("shifts.peopleOnShiftOne")
                        : t("shifts.peopleOnShift").replace("{n}", String(count))
                  }`;
                  return (
                    <td key={iso} className="h-12 p-0">
                      <button
                        type="button"
                        aria-label={label}
                        aria-expanded={isOpen}
                        aria-controls="my-schedule-crew"
                        onClick={() => setOpen(isOpen ? null : { date: iso, name })}
                        className={`flex h-12 w-full flex-col items-center justify-center overflow-hidden rounded-md px-px interactive ${
                          mineShift
                            ? "bg-app-coral text-on-fill"
                            : isOpen
                              ? "bg-hairline text-ink"
                              : "bg-screen text-ink"
                        } ${isOpen ? "ring-2 ring-app-coral" : ""}`}
                      >
                        {mineShift ? (
                          <>
                            {/* Hour:minute only — "7:45 AM" does not fit ~35px at
                                360; the full hours are in the crew card. */}
                            <span dir="ltr" className="type-caption leading-tight">
                              {compactTime(mineShift.startTime, clockFormat)}
                            </span>
                            <span className="w-full truncate text-center type-caption leading-tight">
                              {model.mine(mineShift.id)}
                            </span>
                          </>
                        ) : (
                          <span className="type-label">{count}</span>
                        )}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Always rendered (empty = hidden) so screen readers announce what fills it. */}
      <section
        id="my-schedule-crew"
        aria-live="polite"
        className="flex flex-col gap-sm rounded-lg bg-card p-md empty:hidden"
      >
        {open
          ? openShifts.map((s) => <ShiftCrew key={s.id} shift={s} model={model} clockFormat={clockFormat} />)
          : null}
      </section>
    </>
  );
}

/** "Sun 20.12 · Morning 07:45–15:30" + who is on it, per position. */
function ShiftCrew({
  shift,
  model,
  clockFormat,
  showDay = true,
}: {
  shift: Shift;
  model: WeekModel;
  clockFormat: "24" | "12";
  showDay?: boolean;
}) {
  const { t, locale } = useI18n();
  const crew = model.crew(shift.id);
  return (
    <div className="flex flex-col gap-2xs">
      <p className="flex flex-wrap items-baseline gap-x-xs type-label text-ink">
        <span>
          {showDay
            ? `${weekdayLong(weekdayOfIso(shift.date), locale)} ${formatDayMonth(dateOf(shift.date), locale)} · `
            : ""}
          {shift.name}
        </span>
        <span dir="ltr" className="type-caption text-muted">
          {formatHours(shift.startTime, shift.endTime, clockFormat, locale)}
          {isOvernight(shift.startTime, shift.endTime) ? ` ${t("shifts.nextDayMark")}` : ""}
        </span>
      </p>
      {crew.length === 0 ? (
        <p className="type-caption text-muted">{t("shifts.nobodyOnShift")}</p>
      ) : (
        <ul className="flex flex-col gap-2xs">
          {crew.map((c) => (
            <li key={c.positionId} className="type-body text-ink">
              <span className="text-muted">{c.positionName}: </span>
              {c.employeeIds.map((id, i) => (
                <span key={id}>
                  {i > 0 ? t("shifts.listSeparator") : ""}
                  {id === model.data.meId ? (
                    <strong className="font-semibold text-app-coral">{t("shifts.me")}</strong>
                  ) : (
                    model.personName(id)
                  )}
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --- list --------------------------------------------------------------------

function WeekList({ model }: { model: WeekModel }) {
  const { t, locale } = useI18n();
  const [clockFormat] = useClockFormat(locale);
  return (
    <>
      {model.myShifts.length > 0 ? (
        <section aria-labelledby="my-shifts" className="flex flex-col gap-xs">
          <h2 id="my-shifts" className="type-label text-ink">
            {t("shifts.myShiftsTitle")}
          </h2>
          <ul className="flex flex-col gap-xs">
            {model.myShifts.map((s) => (
              <li key={s.id} className="flex flex-col gap-2xs rounded-lg bg-app-coral px-md py-sm text-on-fill">
                <span className="type-label">
                  {weekdayLong(weekdayOfIso(s.date), locale)} {formatDayMonth(dateOf(s.date), locale)} · {s.name}
                </span>
                <span className="flex items-baseline gap-xs type-caption">
                  <span dir="ltr">
                    {formatHours(s.startTime, s.endTime, clockFormat, locale)}
                    {isOvernight(s.startTime, s.endTime) ? ` ${t("shifts.nextDayMark")}` : ""}
                  </span>
                  <span>· {model.mine(s.id)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="whole-week" className="flex flex-col gap-xs">
        <h2 id="whole-week" className="type-label text-ink">
          {t("shifts.wholeSchedule")}
        </h2>
        {model.dates.map((iso, wd) => {
          const day = model.data.shifts.filter((s) => s.date === iso).sort(compareShifts);
          if (day.length === 0) return null;
          return (
            <div key={iso} className="flex flex-col gap-sm rounded-lg bg-card p-md">
              <h3 className="type-label text-muted">
                {weekdayLong(wd, locale)} {formatDayMonth(dateOf(iso), locale)}
              </h3>
              {day.map((s) => (
                <ShiftCrew key={s.id} shift={s} model={model} clockFormat={clockFormat} showDay={false} />
              ))}
            </div>
          );
        })}
      </section>
    </>
  );
}
