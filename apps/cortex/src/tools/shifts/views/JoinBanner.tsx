"use client";

/**
 * The manager's "joined the business, not in the shifts tool yet" banner (stage
 * 3, part 1). People who join by the business link (/i/…) and are approved in
 * the staff tool become org members but NOT shift employees; this is where the
 * manager notices them.
 *
 *   Counts `newMembersForBanner`: members not in the tool, without managers.
 *   "Add"     → the existing add-employees window, limited to these people
 *               (adding also puts the tool on their home screen, #51).
 *   "Not now" → hides the banner until SOMEONE NEW joins: the shown user ids are
 *               remembered on this device (localStorage), and the banner comes
 *               back only for an id not in that list. No migration.
 *
 * Manager screens only (the member list is manager-only on the server).
 */
import { useState, useSyncExternalStore } from "react";
import { useI18n } from "@/i18n";
import { useOrgMembers, useShiftEmployees } from "@/lib/query/useShiftsStaff";
import { memberName, newMembersForBanner } from "../people";
import { AddEmployeesModal } from "./AddEmployeesModal";

/** Per business: a manager of two businesses dismisses each one separately. */
const storageKey = (orgId: string) => `cortex.shifts.joinBanner.dismissed.${orgId}`;
const CHANGE_EVENT = "cortex-shifts-join-banner";

function readDismissed(orgId: string): string {
  try {
    return window.localStorage.getItem(storageKey(orgId)) ?? "[]";
  } catch {
    return "[]";
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function parseIds(raw: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

function dismiss(orgId: string, ids: string[]) {
  try {
    // Only the people shown now are kept — the list never grows without bound.
    window.localStorage.setItem(storageKey(orgId), JSON.stringify(ids));
  } catch {
    // Private mode / storage full: the banner simply stays.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function JoinBanner({ orgId }: { orgId: string }) {
  const { t, locale } = useI18n();
  const { members, isSuccess: membersReady } = useOrgMembers();
  const { employees, isSuccess: employeesReady } = useShiftEmployees();
  // "[]" on the server and in the first client render — no hydration mismatch.
  const dismissedRaw = useSyncExternalStore(subscribe, () => readDismissed(orgId), () => "[]");
  // The people the add window was opened FOR. It shows only while one of them
  // is still not in the tool: once all are added it closes with the banner,
  // and someone joining later never reopens it by itself.
  const [addingFor, setAddingFor] = useState<readonly string[] | null>(null);

  if (!membersReady || !employeesReady) return null;
  const people = newMembersForBanner(members, employees, locale);
  const adding = addingFor !== null && people.some((m) => addingFor.includes(m.userId));
  const dismissed = parseIds(dismissedRaw);
  const hasNew = people.some((m) => !dismissed.has(m.userId));
  if (people.length === 0 || (!hasNew && !adding)) return null;

  const title =
    people.length === 1
      ? t("shifts.joinBannerOne")
      : t("shifts.joinBannerMany").replace("{count}", String(people.length));
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format(people.map(memberName));

  return (
    <>
      <section
        aria-label={title}
        className="flex flex-col gap-xs rounded-lg bg-app-coral/10 px-md py-sm"
      >
        <p className="type-label text-ink">{title}</p>
        <p className="line-clamp-2 type-caption text-muted">{names}</p>
        <div className="flex flex-wrap items-center gap-xs pt-2xs">
          <button
            type="button"
            onClick={() => setAddingFor(people.map((m) => m.userId))}
            className="min-h-11 rounded-pill bg-app-coral px-md type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
          >
            {t("shifts.joinBannerAdd")}
          </button>
          <button
            type="button"
            onClick={() => dismiss(orgId, people.map((m) => m.userId))}
            className="min-h-11 rounded-pill px-sm type-label text-muted interactive"
          >
            {t("shifts.joinBannerLater")}
          </button>
        </div>
      </section>
      {adding ? (
        <AddEmployeesModal onlyUserIds={addingFor} onClose={() => setAddingFor(null)} />
      ) : null}
    </>
  );
}
