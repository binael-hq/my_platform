"use client";

/** The add-employees window, shared by the Employees screen ("+ Add employee")
 * and the join banner (limited to the newly joined people). */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/i18n";
import { runIntentAction } from "@/cortex/actions";
import type { AddEmployeesResult, Employee } from "../logic";
import { memberName, membersNotInTool } from "../people";
import { SHIFT_EMPLOYEES_KEY, useOrgMembers, useShiftEmployees } from "@/lib/query/useShiftsStaff";
import { Modal, WriteErrorBanner, useMounted, type WriteErrorCode } from "./shared";
import { contactLabel } from "@/lib/staff-email";

/** "+ Add employee": active org members not in the tool yet, one by one or all.
 * `onlyUserIds` limits the list (the join banner's people). */
export function AddEmployeesModal({
  onClose,
  onlyUserIds,
}: {
  onClose: () => void;
  onlyUserIds?: readonly string[];
}) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const { members } = useOrgMembers();
  const { employees } = useShiftEmployees();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<WriteErrorCode | null>(null);
  const [failedCount, setFailedCount] = useState(0);

  const only = onlyUserIds ? new Set(onlyUserIds) : null;
  const candidates = membersNotInTool(members, employees, locale).filter(
    (m) => only === null || only.has(m.userId),
  );

  async function add(userIds: string[]) {
    if (submitting || userIds.length === 0) return;
    setSubmitting(true);
    setError(null);
    setFailedCount(0);
    try {
      const res = await runIntentAction("shifts.add_employees", { userIds });
      if (!res.ok) {
        if (mounted.current) setError(res.code);
        return;
      }
      const { created, failed } = res.data as AddEmployeesResult;
      queryClient.setQueryData<Employee[]>(SHIFT_EMPLOYEES_KEY, (prev) => [
        ...(prev ?? []),
        ...created,
      ]);
      if (mounted.current) setFailedCount(failed.length);
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  }

  return (
    <Modal title={t("shifts.addEmployeesTitle")} onClose={onClose} onSubmit={(e) => e.preventDefault()}>
      <WriteErrorBanner code={error} />
      {failedCount > 0 ? (
        <p role="alert" className="type-caption text-danger">
          {t("shifts.addFailedSome").replace("{count}", String(failedCount))}
        </p>
      ) : null}
      {candidates.length === 0 ? (
        <p className="type-label text-muted">{t("shifts.allMembersInTool")}</p>
      ) : (
        <>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void add(candidates.map((m) => m.userId))}
            className="rounded-md bg-app-coral/15 py-sm type-label text-app-coral interactive motion-safe:active:scale-[0.97]"
          >
            {t("shifts.addAll")} ({candidates.length})
          </button>
          <ul className="flex flex-col divide-y divide-hairline">
            {candidates.map((m) => (
              <li key={m.userId} className="flex items-center gap-sm py-xs">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate type-body text-ink">{memberName(m)}</span>
                  <span dir="ltr" className="truncate text-start type-caption text-muted">
                    {contactLabel(m.email)}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void add([m.userId])}
                  className="shrink-0 rounded-pill bg-app-coral px-sm py-2xs type-caption text-on-fill interactive motion-safe:active:scale-[0.97]"
                >
                  {t("shifts.addThis")}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <button
        type="button"
        onClick={onClose}
        className="rounded-md bg-hairline py-sm type-label text-ink interactive motion-safe:active:scale-[0.97]"
      >
        {t("shifts.close")}
      </button>
    </Modal>
  );
}
