"use client";

/**
 * "My account" — change email (#69; not for a phone employee), change password,
 * sign out, and account deletion (a request
 * with 30 days to cancel — DeleteAccountSection, ARCHITECTURE.md #63). The same full-bleed Screen frame
 * and settings-list sections as the rest of the profile flow; the password form
 * uses the exact field / error / submit recipe of /set-password and the edit
 * profile screen (closed `.type-*` set, `.interactive`, tokens only).
 *
 * Live client checks (the shared password rule — lib/password-rules.ts, shown as
 * a live checklist —, new entries match, new ≠ current) gate the submit;
 * the server re-checks all of them and verifies the current password before
 * updating. On success the three fields clear and a quiet status line appears.
 */
import { useActionState, useId, useState } from "react";
import { Screen } from "@/components/profile/Screen";
import { ListSection } from "@/components/profile/SettingsList";
import { SignOutRow } from "@/components/profile/SignOutRow";
import { CheckIcon, InfoIcon } from "@/components/icons";
import { PasswordInput } from "@/components/PasswordInput";
import { PasswordRules } from "@/components/PasswordRules";
import { isPasswordStrong } from "@/lib/password-rules";
import { useI18n } from "@/i18n";
import { PasskeysSection } from "@/components/passkeys/PasskeysSection";
import { changePasswordAction, type ChangePasswordState } from "./actions";
import { contactLabel, isInternalStaffEmail } from "@/lib/staff-email";
import { DeleteAccountSection } from "./DeleteAccountSection";
import { ChangeEmailSection } from "./ChangeEmailSection";

/** Email-change state (page.tsx; ARCHITECTURE.md #69). */
export interface EmailChangeContext {
  /** The address waiting for its confirmation link, or null. */
  pendingEmail: string | null;
  /** Just back from a confirmation link. */
  confirmed: boolean;
}

/** What the deletion section needs (read by page.tsx; ARCHITECTURE.md #63). */
export interface DeletionContext {
  /** ISO time of a pending request, or null. */
  requestedAt: string | null;
  /** ISO time the account is due for deletion, or null. */
  dueAt: string | null;
  /** Businesses the user manages that have other members. */
  businesses: Array<{ name: string; others: number }>;
  /** Shared lists / plans (own small orgs) with other members. */
  sharedCount: number;
}

const initialState: ChangePasswordState = { error: null, done: false };

export function AccountView({
  email,
  emailChange,
  deletion,
}: {
  email: string;
  emailChange: EmailChangeContext;
  deletion: DeletionContext;
}) {
  const { t } = useI18n();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const rulesId = useId();

  // Wrap the server action so a success clears the fields in the same update —
  // no effect needed, and a failure keeps what the user typed.
  const [state, formAction, pending] = useActionState(
    async (prev: ChangePasswordState, formData: FormData) => {
      const next = await changePasswordAction(prev, formData);
      if (next.done) {
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
      }
      return next;
    },
    initialState,
  );

  // Shown only once the user has typed, so untouched fields are never pre-flagged.
  const mismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;
  const same = newPassword.length > 0 && newPassword === currentPassword;
  const invalid =
    currentPassword.length === 0 ||
    !isPasswordStrong(newPassword) ||
    newPassword !== confirmPassword ||
    newPassword === currentPassword;

  const clientError = mismatch ? t("account.mismatch") : same ? t("account.samePassword") : null;
  const errorText = clientError ?? (state.error ? t(state.error) : null);
  // The success line belongs to the last submit; hide it once the user types again.
  const showSuccess = state.done && !currentPassword && !newPassword && !confirmPassword;

  const fieldClass =
    "min-h-11 w-full rounded-md bg-card px-sm py-xs type-body text-ink outline-none placeholder:text-muted interactive";

  return (
    <Screen center={<h1 className="truncate type-title text-ink">{t("account.title")}</h1>}>
      {email ? (
        <div className="flex flex-col items-center gap-2xs pt-lg">
          {/* An internal address (an employee added by phone, #48) is never shown:
              the phone stands in for it, labelled "טלפון". A real email has no
              label here: the "אימייל" section right below already names it.
              Either is LTR under an RTL layout. */}
          {isInternalStaffEmail(email) ? (
            <span className="type-label text-muted">{t("account.phone")}</span>
          ) : null}
          <span className="type-heading text-ink" dir="ltr">
            {contactLabel(email)}
          </span>
        </div>
      ) : null}

      {/* #69 — not for an employee added by phone (no mailbox behind the address). */}
      {email && !isInternalStaffEmail(email) ? (
        <ChangeEmailSection email={email} change={emailChange} />
      ) : null}

      <ListSection title={t("account.sectionPassword")}>
        <form action={formAction} className="flex w-full flex-col gap-md px-2xs pt-xs">
          {/* Lets password managers tie the new password to this account. */}
          {/* The phone for an internal address — what the employee types to sign in. */}
          <input type="hidden" name="username" autoComplete="username" value={contactLabel(email)} />

          <label className="flex flex-col gap-2xs">
            <span className="type-label text-muted">{t("account.currentPassword")}</span>
            <PasswordInput
              name="currentPassword"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className={`${fieldClass} text-start`}
            />
          </label>

          <label className="flex flex-col gap-2xs">
            <span className="type-label text-muted">{t("account.newPassword")}</span>
            <PasswordInput
              name="newPassword"
              required
              autoComplete="new-password"
              aria-describedby={rulesId}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={`${fieldClass} text-start`}
            />
          </label>
          <PasswordRules id={rulesId} password={newPassword} />

          <label className="flex flex-col gap-2xs">
            <span className="type-label text-muted">{t("account.confirmPassword")}</span>
            <PasswordInput
              name="confirmPassword"
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className={`${fieldClass} text-start`}
            />
          </label>

          {errorText ? (
            <p
              role="alert"
              className="flex items-start gap-xs rounded-md bg-danger/10 px-sm py-xs type-label text-danger"
            >
              <InfoIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
              <span>{errorText}</span>
            </p>
          ) : null}

          {/* Success mirrors the error block exactly — tinted surface, icon + text
              — in the `success` token, so the ✓ carries the meaning without colour. */}
          {showSuccess ? (
            <p
              role="status"
              className="flex items-start gap-xs rounded-md bg-success/10 px-sm py-xs type-label text-success"
            >
              <CheckIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
              <span>{t("account.success")}</span>
            </p>
          ) : null}

          <button
            type="submit"
            disabled={pending || invalid}
            className="min-h-11 w-full rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]"
          >
            {pending ? t("account.saving") : t("account.submit")}
          </button>
        </form>
      </ListSection>

      {/* #50 — nothing unless NEXT_PUBLIC_PASSKEYS_ENABLED=true. */}
      <PasskeysSection />

      {/* Sign-out — the same lone destructive row as on the profile screen. */}
      <ListSection title={t("account.sectionSession")}>
        <SignOutRow email={email} />
      </ListSection>

      {/* #63 — a request with 30 days to cancel; nothing is deleted yet. */}
      <DeleteAccountSection deletion={deletion} />
    </Screen>
  );
}
