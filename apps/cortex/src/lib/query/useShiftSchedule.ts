"use client";

/**
 * react-query hook for a week's SCHEDULE in the shifts tool (stage 3): the
 * schedule row, its dated shifts, requirements and assignments, in one server
 * call (`shifts.get_schedule`). Keyed by the week's Sunday; every write on the
 * schedule replaces this cache with what the server returns.
 */
import { useQuery } from "@tanstack/react-query";
import { runIntentAction } from "@/cortex/actions";
import type { MySchedule, ScheduleBundle } from "@/tools/shifts/logic";

export const scheduleKey = (weekStart: string) => ["shifts", "schedule", weekStart] as const;

export function useShiftSchedule(weekStart: string | null) {
  const query = useQuery({
    queryKey: scheduleKey(weekStart ?? ""),
    enabled: weekStart !== null,
    queryFn: async (): Promise<ScheduleBundle> => {
      const res = await runIntentAction("shifts.get_schedule", { weekStart });
      // The code travels as the Error message (schemaMissing vs a plain failure).
      if (!res.ok) throw new Error(res.code);
      return res.data as ScheduleBundle;
    },
  });
  return { ...query, bundle: query.data ?? null };
}

/** Positions some schedule uses — they can't be deleted (positions screen).
 * Invalidated by every schedule write. */
export const SCHEDULE_POSITIONS_KEY = ["shifts", "schedulePositions"] as const;

export function usePositionsInSchedules() {
  const query = useQuery({
    queryKey: SCHEDULE_POSITIONS_KEY,
    queryFn: async (): Promise<string[]> => {
      const res = await runIntentAction("shifts.positions_in_schedules", {});
      if (!res.ok) throw new Error(res.code);
      return (res.data as { positionIds: string[] }).positionIds;
    },
  });
  return { ...query, positionIds: query.data ?? [] };
}

/** The EMPLOYEE's view of a week ("My schedule"): published only, names only. */
export const myScheduleKey = (weekStart: string) => ["shifts", "mySchedule", weekStart] as const;

export function useMySchedule(weekStart: string | null) {
  const query = useQuery({
    queryKey: myScheduleKey(weekStart ?? ""),
    enabled: weekStart !== null,
    queryFn: async (): Promise<MySchedule> => {
      const res = await runIntentAction("shifts.my_schedule", { weekStart });
      if (!res.ok) throw new Error(res.code);
      return res.data as MySchedule;
    },
  });
  return { ...query, mySchedule: query.data ?? null };
}
