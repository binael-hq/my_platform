"use client";

/**
 * Where the manager is inside the staff tool — kept in the URL's query string so
 * the phone's back button and a refresh behave (same approach as shifts/nav.ts):
 *
 *   (none)        → members (the opening section)
 *   ?view=add     → add an employee
 *   ?view=roles   → the org's roles (read-only)
 *
 * Switching section PUSHES a history entry (back returns to the previous one).
 * `window.history.pushState` is synced by Next into `useSearchParams` with no
 * server round-trip.
 */
import { useCallback } from "react";
import { useSearchParams } from "next/navigation";

export type StaffSection = "members" | "add" | "roles";

export function staffHref(section: StaffSection): string {
  return section === "members" ? "" : `?view=${section}`;
}

export function useStaffNav() {
  const params = useSearchParams();
  const view = params.get("view");
  const section: StaffSection = view === "add" || view === "roles" ? view : "members";

  const go = useCallback((next: StaffSection) => {
    window.history.pushState(null, "", `${window.location.pathname}${staffHref(next)}`);
  }, []);

  return { section, go };
}
