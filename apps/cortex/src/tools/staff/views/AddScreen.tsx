"use client";

/**
 * Staff — the ADD section (`?view=add`). Two modes:
 *
 *   One employee   — email, name, optional Israeli mobile. The same
 *                    `staff.add_member` write as before (+ `phone`); after a
 *                    successful add the form clears, the members cache refreshes,
 *                    and the first-login link is requested straight away. With a
 *                    phone, "Send on WhatsApp" opens a chat WITH that number.
 *   Several        — up to 20 rows (name / email / phone), typed or read from a
 *                    pasted list (tools/staff/bulk.ts). Rows are sent ONE AT A
 *                    TIME through the same intent (no new bulk write, no new
 *                    permission); each created account then gets its link. The
 *                    result: a list with a WhatsApp + copy per employee; rows that
 *                    failed stay in the editor with their reason, to fix and resend.
 *
 * Email is required in both modes: an account without email needs a decision
 * that is still open (see docs/Cortex-Roadmap.md, "Staff by phone").
 * For an EXISTING account that was only linked, the server refuses the link
 * ("loginLinkNotEligible") — they sign in with their own details.
 */
import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { runIntentAction } from "@/cortex/actions";
import { useI18n, type MessageKey } from "@/i18n";
import { CloseIcon } from "@/components/icons";
import { STAFF_MEMBERS_KEY } from "@/lib/query/useStaffMembers";
import { normalizeIsraeliMobile } from "@/lib/israeli-phone";
import {
  BULK_MAX_ROWS,
  EMPTY_ROW,
  isBlankRow,
  parseBulkText,
  rowProblem,
  type BulkRow,
  type RowProblem,
} from "../bulk";
import type { StaffLoginLink } from "../login-link-core";
import {
  ErrorLine,
  FIELD_CLASS,
  LoginLinkPanel,
  PENDING_LOGINS_KEY,
  StaffHeader,
  useLoginLink,
  useMounted,
  type WriteErrorCode,
} from "./shared";

type Mode = "one" | "many";

/** The add failure → its message key (shared by both modes). */
function addErrorKey(code: WriteErrorCode): MessageKey {
  return code === "emailExists"
    ? "staff.addMemberEmailExists"
    : code === "alreadyMember"
      ? "staff.addMemberAlreadyMember"
      : code === "invalidPhone"
        ? "staff.invalidPhone"
        : "staff.addMemberFailed";
}

const PROBLEM_KEY: Record<Exclude<RowProblem, null>, MessageKey> = {
  emailMissing: "staff.bulkEmailMissing",
  emailInvalid: "staff.addMemberInvalidEmail",
  phoneInvalid: "staff.invalidPhone",
};

export function AddScreen() {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>("one");

  const modeClass = (active: boolean) =>
    `flex-1 rounded-pill px-sm py-2xs type-label interactive ${
      active ? "bg-app-teal text-on-fill" : "text-muted"
    }`;

  return (
    <section className="flex flex-col gap-sm">
      <StaffHeader title={t("staff.addMember")} />
      <div role="tablist" className="flex gap-2xs rounded-pill bg-card p-2xs">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "one"}
          onClick={() => setMode("one")}
          className={modeClass(mode === "one")}
        >
          {t("staff.modeOne")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "many"}
          onClick={() => setMode("many")}
          className={modeClass(mode === "many")}
        >
          {t("staff.modeMany")}
        </button>
      </div>
      {/* Both stay mounted: a batch in flight is not lost on a mode switch. */}
      <div className={mode === "one" ? "contents" : "hidden"}>
        <AddOne />
      </div>
      <div className={mode === "many" ? "contents" : "hidden"}>
        <AddMany />
      </div>
    </section>
  );
}

function AddOne() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const loginLink = useLoginLink();
  const issueLink = loginLink.issue;

  const [newEmail, setNewEmail] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Its own error state, so an add failure never clobbers another alert.
  const [addError, setAddError] = useState<WriteErrorCode | null>(null);
  const [addedName, setAddedName] = useState<string | null>(null);

  const phoneInvalid = newPhone.trim() !== "" && !normalizeIsraeliMobile(newPhone);

  const addMember = useCallback(async () => {
    // GUARD double-submit: the button is disabled while submitting, this is belt-
    // and-suspenders. `submitting` is in deps so the closure reads a fresh value.
    if (submitting || phoneInvalid) return;
    setSubmitting(true);
    setAddError(null);
    setAddedName(null);
    try {
      const res = await runIntentAction("staff.add_member", {
        email: newEmail,
        displayName: newDisplayName,
        phone: newPhone,
      });
      if (res.ok) {
        // The name for the WhatsApp message — same fallback as the server's.
        const email = newEmail.trim();
        const name = newDisplayName.trim() || (email.split("@")[0] ?? "");
        const { userId } = res.data as { userId: string };
        // Clear, then refresh the SHARED cache so the new member loads.
        setNewEmail("");
        setNewDisplayName("");
        setNewPhone("");
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: STAFF_MEMBERS_KEY }),
          queryClient.invalidateQueries({ queryKey: PENDING_LOGINS_KEY }),
        ]);
        if (mounted.current) {
          setAddedName(name);
          void issueLink(userId, "new", name);
        }
      } else if (mounted.current) {
        setAddError(res.code);
      }
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  }, [submitting, phoneInvalid, newEmail, newDisplayName, newPhone, queryClient, mounted, issueLink]);

  return (
    <>
      <p className="type-label text-muted">{t("staff.addHint")}</p>

      {/* noValidate: the SERVER validates and answers in the app's language (as
          before), not the browser's own popup. */}
      <form
        noValidate
        className="flex flex-col gap-xs"
        onSubmit={(e) => {
          e.preventDefault();
          void addMember();
        }}
      >
        <label className="flex flex-col gap-2xs">
          <span className="type-label text-muted">{t("staff.addMemberEmail")}</span>
          <input
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            type="email"
            autoComplete="email"
            dir="ltr"
            className={`${FIELD_CLASS} text-start`}
          />
        </label>

        <label className="flex flex-col gap-2xs">
          <span className="type-label text-muted">{t("staff.addMemberName")}</span>
          <input
            value={newDisplayName}
            onChange={(e) => setNewDisplayName(e.target.value)}
            type="text"
            autoComplete="name"
            className={FIELD_CLASS}
          />
        </label>

        <label className="flex flex-col gap-2xs">
          <span className="type-label text-muted">{t("staff.addPhone")}</span>
          <input
            value={newPhone}
            onChange={(e) => setNewPhone(e.target.value)}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            dir="ltr"
            placeholder="050-1234567"
            aria-invalid={phoneInvalid}
            className={`${FIELD_CLASS} text-start`}
          />
        </label>
        {phoneInvalid ? (
          <p className="type-label text-danger">{t("staff.invalidPhone")}</p>
        ) : null}

        {addError ? <ErrorLine>{t(addErrorKey(addError))}</ErrorLine> : null}

        <button
          type="submit"
          disabled={submitting || phoneInvalid}
          className="self-start rounded-pill bg-app-teal px-md py-xs type-label text-on-fill interactive disabled:opacity-60 motion-safe:active:scale-[0.97]"
        >
          {submitting ? t("staff.addMemberSubmitting") : t("staff.addMemberSubmit")}
        </button>
      </form>

      {addedName !== null ? (
        <p role="status" className="type-label text-muted">
          {t("staff.addMemberSuccess")}
        </p>
      ) : null}

      {loginLink.renderPanel("new")}
    </>
  );
}

/** One row's outcome after a batch. */
type BulkResult =
  | { kind: "link"; name: string; link: StaffLoginLink }
  | { kind: "linked"; name: string }
  | { kind: "linkFailed"; name: string };

function AddMany() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();

  const [paste, setPaste] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [rows, setRows] = useState<BulkRow[]>([{ ...EMPTY_ROW }, { ...EMPTY_ROW }, { ...EMPTY_ROW }]);
  // Server failures from the last batch, by row index (the row stays to retry).
  const [rowErrors, setRowErrors] = useState<Record<number, WriteErrorCode>>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<BulkResult[]>([]);

  const filled = rows.map((r, i) => ({ r, i })).filter(({ r }) => !isBlankRow(r));
  const problems = filled.map(({ r }) => rowProblem(r));
  const canSubmit = filled.length > 0 && problems.every((p) => p === null) && progress === null;

  const readPaste = () => {
    const parsed = parseBulkText(paste);
    if (parsed.rows.length === 0) return;
    setRows(parsed.rows);
    setTruncated(parsed.truncated);
    setRowErrors({});
    setPaste("");
  };

  const setCell = (index: number, key: keyof BulkRow, value: string) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, [key]: value } : r)));
    setRowErrors((prev) => {
      if (!(index in prev)) return prev;
      const next = { ...prev };
      delete next[index];
      return next;
    });
  };

  const removeRow = (index: number) => {
    setRows((prev) => {
      const next = prev.filter((_, i) => i !== index);
      return next.length > 0 ? next : [{ ...EMPTY_ROW }];
    });
    setRowErrors({});
  };

  const submit = async () => {
    if (!canSubmit) return;
    const batch = filled;
    setProgress({ done: 0, total: batch.length });
    setRowErrors({});
    setResults([]);
    const failed: Array<{ row: BulkRow; code: WriteErrorCode }> = [];
    const done: BulkResult[] = [];

    // ONE AT A TIME — the same intent as the single form, so every row passes the
    // same server checks; in order, so the results read like the list.
    for (const [n, { r }] of batch.entries()) {
      const email = r.email.trim();
      const name = r.name.trim() || (email.split("@")[0] ?? "");
      const res = await runIntentAction("staff.add_member", {
        email,
        displayName: r.name,
        phone: r.phone,
      });
      if (!res.ok) {
        failed.push({ row: r, code: res.code });
      } else {
        const { userId } = res.data as { userId: string };
        const link = await runIntentAction("staff.issue_login_link", { userId });
        if (link.ok) done.push({ kind: "link", name, link: link.data as StaffLoginLink });
        else if (link.code === "loginLinkNotEligible") done.push({ kind: "linked", name });
        else done.push({ kind: "linkFailed", name });
      }
      if (mounted.current) setProgress({ done: n + 1, total: batch.length });
    }

    await Promise.all([
      queryClient.invalidateQueries({ queryKey: STAFF_MEMBERS_KEY }),
      queryClient.invalidateQueries({ queryKey: PENDING_LOGINS_KEY }),
    ]);
    if (!mounted.current) return;
    setResults(done);
    // The editor keeps ONLY the failed rows, each with its reason.
    setRows(failed.length > 0 ? failed.map((f) => f.row) : [{ ...EMPTY_ROW }]);
    setRowErrors(Object.fromEntries(failed.map((f, i) => [i, f.code])));
    setTruncated(false);
    setProgress(null);
  };

  const cellClass =
    "min-h-10 w-full min-w-0 rounded-md bg-screen px-xs py-2xs type-label text-ink outline-none placeholder:text-muted interactive";

  return (
    <>
      <p className="type-label text-muted">{t("staff.bulkHint")}</p>

      {/* Paste a list → rows. */}
      <div className="flex flex-col gap-xs rounded-md bg-card px-sm py-sm">
        <label className="flex flex-col gap-2xs">
          <span className="type-label text-muted">{t("staff.bulkPasteLabel")}</span>
          <textarea
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            rows={3}
            placeholder={t("staff.bulkPastePlaceholder")}
            className="w-full rounded-md bg-screen px-xs py-xs type-label text-ink outline-none placeholder:text-muted interactive"
          />
        </label>
        <button
          type="button"
          onClick={readPaste}
          disabled={paste.trim() === "" || progress !== null}
          className="self-start rounded-pill bg-app-teal/15 px-sm py-2xs type-label text-app-teal interactive disabled:opacity-60"
        >
          {t("staff.bulkRead")}
        </button>
      </div>
      {truncated ? (
        <p role="status" className="type-label text-warning">
          {t("staff.bulkTruncated").replace("{max}", String(BULK_MAX_ROWS))}
        </p>
      ) : null}

      {/* The rows. */}
      <ol className="flex flex-col gap-xs">
        {rows.map((r, i) => {
          const problem = isBlankRow(r) ? null : rowProblem(r);
          const serverError = rowErrors[i];
          return (
            <li key={i} className="flex flex-col gap-2xs rounded-md bg-card px-sm py-xs">
              <div className="flex items-center gap-xs">
                <span className="w-5 shrink-0 type-caption text-muted">{i + 1}</span>
                <input
                  value={r.name}
                  onChange={(e) => setCell(i, "name", e.target.value)}
                  placeholder={t("staff.bulkName")}
                  aria-label={`${t("staff.bulkName")} ${i + 1}`}
                  className={cellClass}
                />
                <button
                  type="button"
                  onClick={() => removeRow(i)}
                  disabled={progress !== null}
                  aria-label={`${t("staff.bulkRemoveRow")} ${i + 1}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted interactive"
                >
                  <CloseIcon width={14} height={14} />
                </button>
              </div>
              <div className="flex gap-xs">
                <input
                  value={r.email}
                  onChange={(e) => setCell(i, "email", e.target.value)}
                  type="email"
                  dir="ltr"
                  placeholder={t("staff.bulkEmail")}
                  aria-label={`${t("staff.bulkEmail")} ${i + 1}`}
                  className={`${cellClass} flex-[3] text-start`}
                />
                <input
                  value={r.phone}
                  onChange={(e) => setCell(i, "phone", e.target.value)}
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  placeholder={t("staff.bulkPhone")}
                  aria-label={`${t("staff.bulkPhone")} ${i + 1}`}
                  className={`${cellClass} flex-[2] text-start`}
                />
              </div>
              {serverError ? (
                <p role="alert" className="type-caption text-danger">
                  {t(addErrorKey(serverError))}
                </p>
              ) : problem ? (
                <p className="type-caption text-danger">{t(PROBLEM_KEY[problem])}</p>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center gap-xs">
        <button
          type="button"
          onClick={() => setRows((prev) => [...prev, { ...EMPTY_ROW }])}
          disabled={rows.length >= BULK_MAX_ROWS || progress !== null}
          className="rounded-pill bg-card px-sm py-xs type-label text-ink interactive disabled:opacity-60"
        >
          {t("staff.bulkAddRow")}
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={!canSubmit}
          className="rounded-pill bg-app-teal px-md py-xs type-label text-on-fill interactive disabled:opacity-60 motion-safe:active:scale-[0.97]"
        >
          {progress
            ? t("staff.bulkProgress")
                .replace("{done}", String(progress.done))
                .replace("{total}", String(progress.total))
            : t("staff.bulkSubmit").replace("{count}", String(filled.length))}
        </button>
      </div>
      {rows.length >= BULK_MAX_ROWS ? (
        <p className="type-caption text-muted">
          {t("staff.bulkMax").replace("{max}", String(BULK_MAX_ROWS))}
        </p>
      ) : null}

      {/* The batch's results: a WhatsApp + copy per new employee. */}
      {results.length > 0 ? (
        <section className="flex flex-col gap-xs">
          <h2 role="status" className="type-heading text-ink">
            {t("staff.bulkDoneTitle").replace("{count}", String(results.length))}
          </h2>
          <ul className="flex flex-col gap-xs">
            {results.map((res, i) => (
              <li key={i}>
                {res.kind === "link" ? (
                  <LoginLinkPanel
                    name={res.name}
                    result={res.link}
                    onClose={() => setResults((prev) => prev.filter((_, j) => j !== i))}
                  />
                ) : (
                  <div className="flex flex-col gap-2xs rounded-md bg-card px-sm py-sm">
                    <span className="type-heading text-ink">{res.name}</span>
                    <span className="type-label text-muted">
                      {res.kind === "linked" ? t("staff.bulkLinked") : t("staff.bulkLinkFailed")}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
