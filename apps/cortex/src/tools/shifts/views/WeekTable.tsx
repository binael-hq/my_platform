"use client";

/**
 * The weekly board's table — shared by the employee's "My schedule" and the
 * manager's "Shifts" board (stage 3): the week's days as columns, the shifts as
 * rows by NAME (ordered by their earliest start time, then name; a one-off with
 * a new name adds a row; two shifts with the same name on one day share a
 * cell). A day without that shift shows "—". What a cell holds and does is the
 * caller's (`renderCell`, given the cell's shifts — never empty).
 */
import type { ReactNode } from "react";
import { useI18n } from "@/i18n";
import { compareShifts, weekDates } from "../schedule";
import { dateOf, weekdayLong, weekdayNarrow } from "../time";

export interface TableShift {
  id: string;
  date: string;
  name: string;
  startTime: string;
}

/** Row names: by earliest start time, then name. */
export function weekRows(shifts: readonly TableShift[], locale: string): string[] {
  const earliest = new Map<string, string>();
  for (const s of shifts) {
    const cur = earliest.get(s.name);
    if (cur === undefined || s.startTime < cur) earliest.set(s.name, s.startTime);
  }
  return [...earliest.keys()].sort(
    (a, b) => earliest.get(a)!.localeCompare(earliest.get(b)!) || a.localeCompare(b, locale),
  );
}

export function WeekTable<S extends TableShift>({
  weekStart,
  shifts,
  caption,
  renderCell,
  onDay,
}: {
  weekStart: string;
  shifts: readonly S[];
  caption: string;
  /** Makes each day's header a button (the manager's board → that day). */
  onDay?: (weekday: number) => void;
  renderCell: (cell: { shifts: S[]; date: string; weekday: number; name: string }) => ReactNode;
}) {
  const { t, locale } = useI18n();
  const dates = weekDates(weekStart);
  const sorted = [...shifts].sort(compareShifts);
  const rows = weekRows(sorted, locale);
  return (
    <div className="rounded-lg bg-card p-xs">
      <table className="w-full table-fixed border-separate border-spacing-0.5">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="w-12">
              <span className="sr-only">{t("shifts.shiftColumn")}</span>
            </th>
            {dates.map((iso, wd) => (
              <th
                key={iso}
                scope="col"
                abbr={weekdayLong(wd, locale)}
                className="pb-2xs text-center type-caption font-normal text-muted"
              >
                {onDay ? (
                  <button
                    type="button"
                    aria-label={`${weekdayLong(wd, locale)} ${dateOf(iso).getDate()}`}
                    onClick={() => onDay(wd)}
                    className="flex min-h-11 w-full flex-col items-center justify-center rounded-md interactive"
                  >
                    <span className="block type-label text-ink">{weekdayNarrow(wd, locale)}</span>
                    {dateOf(iso).getDate()}
                  </button>
                ) : (
                  <>
                    <span className="block type-label text-ink">{weekdayNarrow(wd, locale)}</span>
                    {dateOf(iso).getDate()}
                  </>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((name) => (
            <tr key={name}>
              <th scope="row" title={name} className="truncate text-start type-caption font-normal text-ink">
                {name}
              </th>
              {dates.map((iso, wd) => {
                const here = sorted.filter((s) => s.date === iso && s.name === name);
                if (here.length === 0)
                  return (
                    <td key={iso} className="h-12 text-center type-caption text-muted">
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">{t("shifts.noShiftThatDay")}</span>
                    </td>
                  );
                return (
                  <td key={iso} className="h-12 p-0">
                    {renderCell({ shifts: here, date: iso, weekday: wd, name })}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
