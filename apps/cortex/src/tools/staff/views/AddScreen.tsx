"use client";

/**
 * Staff — the ADD section (`?view=add`). The same add-member write as before
 * (`staff.add_member`), now a section of its own with the form always open.
 * After a successful add the form clears (ready for the next one), the shared
 * members cache refreshes, and the first-login link is requested straight away —
 * for an EXISTING account that was only linked, the server refuses
 * ("loginLinkNotEligible") and the panel says they sign in with their own details.
 */
import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { runIntentAction } from "@/cortex/actions";
import { useI18n } from "@/i18n";
import { STAFF_MEMBERS_KEY } from "@/lib/query/useStaffMembers";
import {
  ErrorLine,
  FIELD_CLASS,
  PENDING_LOGINS_KEY,
  StaffHeader,
  useLoginLink,
  useMounted,
  type WriteErrorCode,
} from "./shared";

export function AddScreen() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const loginLink = useLoginLink();
  const issueLink = loginLink.issue;

  const [newEmail, setNewEmail] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Its own error state, so an add failure never clobbers another alert.
  const [addError, setAddError] = useState<WriteErrorCode | null>(null);
  const [addedName, setAddedName] = useState<string | null>(null);

  const addMember = useCallback(async () => {
    // GUARD double-submit: the button is disabled while submitting, this is belt-
    // and-suspenders. `submitting` is in deps so the closure reads a fresh value.
    if (submitting) return;
    setSubmitting(true);
    setAddError(null);
    setAddedName(null);
    try {
      const res = await runIntentAction("staff.add_member", {
        email: newEmail,
        displayName: newDisplayName,
      });
      if (res.ok) {
        // The name for the WhatsApp message — same fallback as the server's.
        const email = newEmail.trim();
        const name = newDisplayName.trim() || (email.split("@")[0] ?? "");
        const { userId } = res.data as { userId: string };
        // Clear, then refresh the SHARED cache so the new member loads.
        setNewEmail("");
        setNewDisplayName("");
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
  }, [submitting, newEmail, newDisplayName, queryClient, mounted, issueLink]);

  return (
    <section className="flex flex-col gap-sm">
      <StaffHeader title={t("staff.addMember")} />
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

        {addError ? (
          <ErrorLine>
            {addError === "emailExists"
              ? t("staff.addMemberEmailExists")
              : addError === "alreadyMember"
                ? t("staff.addMemberAlreadyMember")
                : t("staff.addMemberFailed")}
          </ErrorLine>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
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
    </section>
  );
}
