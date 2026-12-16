"use client";

/**
 * Employees — the org members taking part in shifts.
 *
 *   "+ Add employee" → a picker of active org members NOT yet in the tool, each
 *                      with "Add", plus "Add everyone" (one server call).
 *   ✎ on a row      → opens it in place: a shift-lead switch, a checkbox per
 *                      position, and "Left" behind a confirm (stage 3).
 *                      Each change saves immediately (no separate Save).
 *   "Left" section    → employees marked left, each with "Return". Their
 *                      history (submissions, past assignments) stays.
 *
 * Someone who left the ORG is hidden (`visibleEmployees`) — their row stays in
 * the DB. Managers only (page redirect; RLS needs `shifts.manage` to write).
 * Every write reconciles the shared caches; toggles are optimistic with revert.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/i18n";
import { runIntentAction } from "@/cortex/actions";
import { CheckIcon, ComposeIcon } from "@/components/icons";
import type { AccessLevel, Employee, EmployeePosition } from "../logic";
import {
  leftEmployees,
  memberName,
  visibleEmployees,
  type VisibleEmployee,
} from "../people";
import { sortPositions, useShiftPositions } from "@/lib/query/useShiftPositions";
import {
  SHIFT_EMPLOYEES_KEY,
  SHIFT_EMPLOYEE_POSITIONS_KEY,
  useOrgMembers,
  useShiftEmployeePositions,
  useShiftEmployees,
} from "@/lib/query/useShiftsStaff";
import {
  AddButton,
  EmptyCard,
  SKELETON,
  ToolHeader,
  WriteErrorBanner,
  useMounted,
  type WriteErrorCode,
} from "./shared";
import { AddEmployeesModal } from "./AddEmployeesModal";
import { JoinBanner } from "./JoinBanner";

export function EmployeesScreen({ orgId }: { orgId: string }) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const membersQ = useOrgMembers();
  const employeesQ = useShiftEmployees();
  const linksQ = useShiftEmployeePositions();
  const positionsQ = useShiftPositions();
  const mounted = useMounted();

  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<WriteErrorCode | null>(null);
  // Rows with a write in flight — their controls are disabled meanwhile.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());

  const loading =
    membersQ.isLoading || employeesQ.isLoading || linksQ.isLoading || positionsQ.isLoading;
  const failed = membersQ.isError || employeesQ.isError || linksQ.isError || positionsQ.isError;

  const visible = visibleEmployees(employeesQ.employees, membersQ.members, locale);
  const left = leftEmployees(employeesQ.employees, membersQ.members, locale);
  const positions = sortPositions(positionsQ.positions, locale);

  /** Run one row's write with its controls locked; revert + report on failure. */
  async function rowWrite(
    rowId: string,
    optimistic: () => void,
    revert: () => void,
    write: () => ReturnType<typeof runIntentAction>,
    onOk?: (data: unknown) => void,
  ) {
    if (pending.has(rowId)) return;
    setPending((prev) => new Set(prev).add(rowId));
    setWriteError(null);
    optimistic();
    try {
      const res = await write();
      if (res.ok) onOk?.(res.data);
      else {
        revert();
        if (mounted.current) setWriteError(res.code);
      }
    } finally {
      if (mounted.current)
        setPending((prev) => {
          const next = new Set(prev);
          next.delete(rowId);
          return next;
        });
    }
  }

  function setAccessLevel(e: VisibleEmployee, accessLevel: AccessLevel) {
    const patch = (level: AccessLevel) =>
      queryClient.setQueryData<Employee[]>(SHIFT_EMPLOYEES_KEY, (prev) =>
        (prev ?? []).map((it) => (it.id === e.id ? { ...it, accessLevel: level } : it)),
      );
    void rowWrite(
      e.id,
      () => patch(accessLevel),
      () => patch(e.accessLevel),
      () => runIntentAction("shifts.set_access_level", { id: e.id, accessLevel }),
    );
  }

  function togglePosition(e: VisibleEmployee, positionId: string) {
    const link = linksQ.links.find((l) => l.employeeId === e.id && l.positionId === positionId);
    if (link) {
      void rowWrite(
        e.id,
        () =>
          queryClient.setQueryData<EmployeePosition[]>(SHIFT_EMPLOYEE_POSITIONS_KEY, (prev) =>
            (prev ?? []).filter((l) => l.id !== link.id),
          ),
        () =>
          queryClient.setQueryData<EmployeePosition[]>(SHIFT_EMPLOYEE_POSITIONS_KEY, (prev) => [
            ...(prev ?? []),
            link,
          ]),
        () => runIntentAction("shifts.unassign_position", { id: link.id }),
      );
    } else {
      // Added for real only once the server returns the new id.
      void rowWrite(
        e.id,
        () => undefined,
        () => undefined,
        () => runIntentAction("shifts.assign_position", { employeeId: e.id, positionId }),
        (data) => {
          const { id } = data as { id: string };
          queryClient.setQueryData<EmployeePosition[]>(SHIFT_EMPLOYEE_POSITIONS_KEY, (prev) => [
            ...(prev ?? []),
            { id, employeeId: e.id, positionId },
          ]);
        },
      );
    }
  }

  /** Mark "left" (true) or bring back (false). Not optimistic: the row moves
   * between the lists only once the server confirms. */
  function setLeft(e: VisibleEmployee, isLeft: boolean) {
    void rowWrite(
      e.id,
      () => undefined,
      () => undefined,
      () => runIntentAction("shifts.set_employee_left", { id: e.id, left: isLeft }),
      (data) => {
        const updated = data as Employee;
        queryClient.setQueryData<Employee[]>(SHIFT_EMPLOYEES_KEY, (prev) =>
          (prev ?? []).map((it) => (it.id === updated.id ? updated : it)),
        );
        if (mounted.current) setOpenId(null);
      },
    );
  }

  return (
    <>
      <ToolHeader
        title={t("shifts.employeesTitle")}
        subtitle={t("shifts.name")}
        action={<AddButton label={t("shifts.addEmployee")} onClick={() => setAdding(true)} />}
      />
      <JoinBanner orgId={orgId} />
      <WriteErrorBanner code={writeError} />

      {adding ? <AddEmployeesModal onClose={() => setAdding(false)} /> : null}

      {loading ? (
        <ul className="flex flex-col divide-y divide-hairline" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex flex-col gap-2xs py-sm">
              <span className={`h-5 w-32 ${SKELETON}`} />
              <span className={`h-4 w-24 ${SKELETON}`} />
            </li>
          ))}
        </ul>
      ) : failed ? (
        <EmptyCard titleKey="shifts.loadFailed" />
      ) : visible.length === 0 ? (
        <EmptyCard
          titleKey="shifts.emptyEmployeesTitle"
          hintKey="shifts.emptyEmployeesHint"
          action={<AddButton label={t("shifts.addEmployee")} onClick={() => setAdding(true)} />}
        />
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {visible.map((e) => {
            const held = linksQ.links
              .filter((l) => l.employeeId === e.id)
              .map((l) => l.positionId);
            const heldNames = positions.filter((p) => held.includes(p.id)).map((p) => p.name);
            const busy = pending.has(e.id);
            return (
              <li key={e.id} className="flex flex-col gap-xs py-sm">
                <div className="flex items-center gap-sm">
                  <div className="flex min-w-0 flex-1 flex-col gap-2xs">
                    <div className="flex items-center gap-xs">
                      <span className="min-w-0 truncate type-heading text-ink">
                        {memberName(e.member)}
                      </span>
                      {e.accessLevel === "shift_lead" ? (
                        <span className="shrink-0 rounded-pill bg-app-coral/15 px-xs py-2xs type-caption text-app-coral">
                          {t("shifts.shiftLead")}
                        </span>
                      ) : null}
                    </div>
                    <span className="truncate type-label text-muted">
                      {heldNames.length > 0 ? heldNames.join(" · ") : t("shifts.noPositions")}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={t("shifts.edit")}
                    aria-expanded={openId === e.id}
                    onClick={() => setOpenId((cur) => (cur === e.id ? null : e.id))}
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full interactive motion-safe:active:scale-[0.97] ${
                      openId === e.id ? "bg-app-coral/15 text-app-coral" : "bg-hairline text-muted"
                    }`}
                  >
                    <ComposeIcon width={16} height={16} />
                  </button>
                </div>

                {openId === e.id ? (
                  <EmployeeEditor
                    employee={e}
                    positions={positions}
                    held={held}
                    busy={busy}
                    onToggleLead={(isLead) => setAccessLevel(e, isLead ? "shift_lead" : "employee")}
                    onTogglePosition={(positionId) => togglePosition(e, positionId)}
                    onLeft={() => setLeft(e, true)}
                    onClose={() => setOpenId(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {!loading && !failed && left.length > 0 ? (
        <section aria-labelledby="shifts-left-title" className="flex flex-col gap-xs pt-md">
          <h2 id="shifts-left-title" className="type-label text-muted">
            {t("shifts.leftTitle")} ({left.length})
          </h2>
          <ul className="flex flex-col divide-y divide-hairline">
            {left.map((e) => (
              <li key={e.id} className="flex items-center gap-sm py-xs">
                <span className="min-w-0 flex-1 truncate type-body text-muted">
                  {memberName(e.member)}
                </span>
                <button
                  type="button"
                  disabled={pending.has(e.id)}
                  onClick={() => setLeft(e, false)}
                  className="min-h-11 shrink-0 rounded-pill bg-hairline px-md type-label text-ink interactive motion-safe:active:scale-[0.97]"
                >
                  {t("shifts.returnEmployee")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/** The in-place editor under an employee row. Every change saves immediately. */
function EmployeeEditor({
  employee,
  positions,
  held,
  busy,
  onToggleLead,
  onTogglePosition,
  onLeft,
  onClose,
}: {
  employee: VisibleEmployee;
  positions: Array<{ id: string; name: string }>;
  held: string[];
  busy: boolean;
  onToggleLead: (isLead: boolean) => void;
  onTogglePosition: (positionId: string) => void;
  onLeft: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const isLead = employee.accessLevel === "shift_lead";

  return (
    <div className="flex flex-col gap-sm rounded-lg bg-card p-md">
      {/* Shift-lead switch. */}
      <button
        type="button"
        role="switch"
        aria-checked={isLead}
        disabled={busy}
        onClick={() => onToggleLead(!isLead)}
        className="flex items-center justify-between gap-sm text-start interactive"
      >
        <span className="type-body text-ink">{t("shifts.shiftLeadToggle")}</span>
        <span
          aria-hidden="true"
          className={`flex h-6 w-11 shrink-0 items-center rounded-pill p-2xs transition-colors ${
            isLead ? "justify-end bg-app-coral" : "justify-start bg-hairline"
          }`}
        >
          <span className="h-5 w-5 rounded-full bg-card shadow-lifted" />
        </span>
      </button>

      {/* Positions — a checkbox per position. */}
      <div className="flex flex-col gap-2xs">
        <span className="type-label text-muted">{t("shifts.positionsLabel")}</span>
        {positions.length === 0 ? (
          <span className="type-caption text-muted">{t("shifts.noPositionsDefined")}</span>
        ) : (
          <div className="flex flex-wrap gap-xs">
            {positions.map((p) => {
              const checked = held.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={busy}
                  onClick={() => onTogglePosition(p.id)}
                  className={`flex items-center gap-2xs rounded-pill px-sm py-xs type-label interactive motion-safe:active:scale-[0.97] ${
                    checked ? "bg-app-coral text-on-fill" : "bg-hairline text-ink"
                  }`}
                >
                  {checked ? <CheckIcon width={14} height={14} aria-hidden /> : null}
                  {p.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* "Left" — behind a confirm. History stays; "Return" undoes it. */}
      {confirmingRemove ? (
        <div role="alert" className="flex flex-col gap-xs rounded-md bg-danger/10 px-sm py-xs">
          <p className="type-label text-danger">
            {t("shifts.confirmLeft").replace("{name}", memberName(employee.member))}
          </p>
          <div className="flex gap-xs">
            <button
              type="button"
              disabled={busy}
              onClick={onLeft}
              className="rounded-pill bg-danger px-sm py-2xs type-caption text-on-fill interactive motion-safe:active:scale-[0.97]"
            >
              {t("shifts.confirmLeftYes")}
            </button>
            <button
              type="button"
              onClick={() => setConfirmingRemove(false)}
              className="rounded-pill bg-hairline px-sm py-2xs type-caption text-ink interactive motion-safe:active:scale-[0.97]"
            >
              {t("shifts.cancel")}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-sm">
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmingRemove(true)}
            className="type-label text-danger underline interactive"
          >
            {t("shifts.markLeft")}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-pill bg-hairline px-md py-xs type-label text-ink interactive motion-safe:active:scale-[0.97]"
          >
            {t("shifts.close")}
          </button>
        </div>
      )}
    </div>
  );
}
