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
 * An email OR a phone is enough in both modes. With no email the server builds
 * an internal address from the phone (lib/staff-email.ts, ARCHITECTURE.md #48);
 * the employee signs in with phone + password after the first link.
 * For an EXISTING account that was only linked, the server refuses the link
 * ("loginLinkNotEligible") — they sign in with their own details.
 */
import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { runIntentAction } from "@/cortex/actions";
import { useI18n, type MessageKey } from "@/i18n";
import { CloseIcon } from "@/components/icons";
import { STAFF_MEMBERS_KEY } from "@/lib/query/useStaffMembers";
import { formatIsraeliMobile, normalizeIsraeliMobile } from "@/lib/israeli-phone";
import { isInternalStaffEmail } from "@/lib/staff-email";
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
        : code === "phoneInUse"
          ? "staff.phoneInUse"
          : code === "contactMissing"
            ? "staff.contactMissing"
            : code === "invalidEmail"
              ? "staff.addMemberInvalidEmail"
              : "staff.addMemberFailed";
}

/** The name for the WhatsApp message when none was typed — same fallback as the
 * server's: the email's local part, or the phone when there is no email. */
function nameFor(name: string, email: string, phone: string): string {
  const typed = name.trim();
  if (typed) return typed;
  const e = email.trim();
  if (e) return e.split("@")[0] ?? "";
  const canonical = normalizeIsraeliMobile(phone);
  return canonical ? formatIsraeliMobile(canonical) : "";
}

const PROBLEM_KEY: Record<Exclude<RowProblem, null>, MessageKey> = {
  contactMissing: "staff.contactMissing",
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
  // An internal-domain address is never typed by hand (the server refuses it too).
  const emailInternal = isInternalStaffEmail(newEmail);
  // Neither an email nor a phone: nothing to add yet (button off, no message).
  const contactMissing = newEmail.trim() === "" && newPhone.trim() === "";
  const blocked = phoneInvalid || emailInternal || contactMissing;

  const addMember = useCallback(async () => {
    // GUARD double-submit: the button is disabled while submitting, this is belt-
    // and-suspenders. `submitting` is in deps so the closure reads a fresh value.
    if (submitting || blocked) return;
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
        const name = nameFor(newDisplayName, newEmail, newPhone);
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
  }, [submitting, blocked, newEmail, newDisplayName, newPhone, queryClient, mounted, issueLink]);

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
        {emailInternal ? (
          <p className="type-label text-danger">{t("staff.addMemberInvalidEmail")}</p>
        ) : null}

        {addError ? <ErrorLine>{t(addErrorKey(addError))}</ErrorLine> : null}

        <button
          type="submit"
          disabled={submitting || blocked}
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
  | { id: number; kind: "link"; name: string; link: StaffLoginLink }
  | { id: number; kind: "linked"; name: string }
  | { id: number; kind: "linkFailed"; name: string };

/** An editor row: the data, a stable id (React key), and the server's refusal
 * from the last batch (kept ON the row, so removing another row can't misplace it). */
type EditorRow = BulkRow & { id: number; error?: WriteErrorCode };

let nextRowId = 1;
const newRow = (data: BulkRow = EMPTY_ROW): EditorRow => ({ ...data, id: nextRowId++ });

function AddMany() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();

  const [paste, setPaste] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [rows, setRows] = useState<EditorRow[]>(() => [newRow(), newRow(), newRow()]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<BulkResult[]>([]);
  // A ref, not state: two fast taps both read the same render's `progress`.
  const running = useRef(false);
  const busy = progress !== null;

  const filled = rows.filter((r) => !isBlankRow(r));
  const canSubmit =
    filled.length > 0 && filled.every((r) => rowProblem(r) === null) && !busy;

  const readPaste = () => {
    const parsed = parseBulkText(paste);
    if (parsed.rows.length === 0) return;
    setRows(parsed.rows.map((r) => newRow(r)));
    setTruncated(parsed.truncated);
    setPaste("");
  };

  const setCell = (id: number, key: keyof BulkRow, value: string) => {
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, [key]: value, error: undefined } : r)),
    );
  };

  const removeRow = (id: number) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.id !== id);
      return next.length > 0 ? next : [newRow()];
    });
  };

  const submit = async () => {
    if (!canSubmit || running.current) return;
    running.current = true;
    const batch = filled;
    setProgress({ done: 0, total: batch.length });
    setResults([]);
    const failed: EditorRow[] = [];
    const done: BulkResult[] = [];

    try {
      // ONE AT A TIME — the same intents as the single form, so every row passes
      // the same server checks; in order, so the results read like the list. A
      // call that THROWS (session expired, network, a deploy mid-batch) fails
      // that row only; the batch goes on and always ends.
      for (const [n, r] of batch.entries()) {
        const email = r.email.trim();
        const name = nameFor(r.name, email, r.phone);
        try {
          const res = await runIntentAction("staff.add_member", {
            email,
            displayName: r.name,
            phone: r.phone,
          });
          if (!res.ok) {
            failed.push({ ...r, error: res.code });
          } else {
            const { userId } = res.data as { userId: string };
            try {
              const link = await runIntentAction("staff.issue_login_link", { userId });
              if (link.ok) {
                done.push({ id: r.id, kind: "link", name, link: link.data as StaffLoginLink });
              } else if (link.code === "loginLinkNotEligible") {
                done.push({ id: r.id, kind: "linked", name });
              } else {
                done.push({ id: r.id, kind: "linkFailed", name });
              }
            } catch {
              done.push({ id: r.id, kind: "linkFailed", name });
            }
          }
        } catch {
          failed.push({ ...r, error: "failed" });
        }
        if (mounted.current) setProgress({ done: n + 1, total: batch.length });
      }
    } finally {
      running.current = false;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: STAFF_MEMBERS_KEY }),
        queryClient.invalidateQueries({ queryKey: PENDING_LOGINS_KEY }),
      ]).catch(() => undefined);
      if (mounted.current) {
        setResults(done);
        // The editor keeps ONLY the failed rows, each with its reason.
        setRows(failed.length > 0 ? failed : [newRow()]);
        setTruncated(false);
        setProgress(null);
      }
    }
  };

  const cellClass =
    "min-h-10 w-full min-w-0 rounded-md bg-screen px-xs py-2xs type-label text-ink outline-none placeholder:text-muted interactive disabled:opacity-60";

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
            disabled={busy}
            rows={3}
            placeholder={t("staff.bulkPastePlaceholder")}
            className="w-full rounded-md bg-screen px-xs py-xs type-label text-ink outline-none placeholder:text-muted interactive disabled:opacity-60"
          />
        </label>
        <button
          type="button"
          onClick={readPaste}
          disabled={paste.trim() === "" || busy}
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

      {/* The rows: name (+ remove), then email, then phone — one per line so each
          field keeps a usable width on a 360px phone. */}
      <ol className="flex flex-col gap-xs">
        {rows.map((r, i) => {
          const problem = isBlankRow(r) ? null : rowProblem(r);
          return (
            <li key={r.id} className="flex flex-col gap-2xs rounded-md bg-card px-sm py-xs">
              <div className="flex items-center gap-xs">
                <span className="w-5 shrink-0 type-caption text-muted">{i + 1}</span>
                <input
                  value={r.name}
                  onChange={(e) => setCell(r.id, "name", e.target.value)}
                  disabled={busy}
                  placeholder={t("staff.bulkName")}
                  aria-label={`${t("staff.bulkName")} ${i + 1}`}
                  className={cellClass}
                />
                <button
                  type="button"
                  onClick={() => removeRow(r.id)}
                  disabled={busy}
                  aria-label={`${t("staff.bulkRemoveRow")} ${i + 1}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted interactive"
                >
                  <CloseIcon width={14} height={14} />
                </button>
              </div>
              <input
                value={r.email}
                onChange={(e) => setCell(r.id, "email", e.target.value)}
                disabled={busy}
                type="email"
                dir="ltr"
                placeholder={t("staff.bulkEmail")}
                aria-label={`${t("staff.bulkEmail")} ${i + 1}`}
                className={`${cellClass} text-start`}
              />
              <input
                value={r.phone}
                onChange={(e) => setCell(r.id, "phone", e.target.value)}
                disabled={busy}
                type="tel"
                inputMode="tel"
                dir="ltr"
                placeholder={t("staff.bulkPhone")}
                aria-label={`${t("staff.bulkPhone")} ${i + 1}`}
                className={`${cellClass} text-start`}
              />
              {r.error ? (
                <p role="alert" className="type-caption text-danger">
                  {t(addErrorKey(r.error))}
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
          onClick={() => setRows((prev) => [...prev, newRow()])}
          disabled={rows.length >= BULK_MAX_ROWS || busy}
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
            {results.map((res) => (
              <li key={res.id}>
                {res.kind === "link" ? (
                  <LoginLinkPanel
                    name={res.name}
                    result={res.link}
                    onClose={() => setResults((prev) => prev.filter((x) => x.id !== res.id))}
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
