"use client";

/**
 * Where the manager is inside the staff tool — kept in the URL's query string so
 * the phone's back button and a refresh behave (same approach as shifts/nav.ts):
 *
 *   (none)        → members (the opening section)
 *   ?view=add     → add an employee
 *   ?view=roles   → the org's roles (read-only)
 *   ?view=join    → the join link and its waiting requests (#68)
 *
 * Switching section PUSHES a history entry (back returns to the previous one).
 * `window.history.pushState` is synced by Next into `useSearchParams` with no
 * server round-trip.
 */
import { useCallback } from "react";
import { useSearchParams } from "next/navigation";

export type StaffSection = "members" | "add" | "roles" | "join";

export function staffHref(section: StaffSection): string {
  return section === "members" ? "" : `?view=${section}`;
}

export function useStaffNav() {
  const params = useSearchParams();
  const view = params.get("view");
  const section: StaffSection = view === "add" || view === "roles" || view === "join" ? view : "members";

  // Tapping the section already open adds no history entry (Back stays one tap).
  const go = useCallback(
    (next: StaffSection) => {
      if (next === section) return;
      window.history.pushState(null, "", `${window.location.pathname}${staffHref(next)}`);
    },
    [section],
  );

  return { section, go };
}
