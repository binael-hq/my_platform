"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useI18n } from "@/i18n";
import { CheckIcon, InfoIcon } from "@/components/icons";
import { requestPasswordResetAction, type ForgotPasswordState } from "./actions";

const initialState: ForgotPasswordState = { sent: false, error: null };

/**
 * The forgot-password form — styled exactly like {@link LoginForm} (same field
 * recipe, `.interactive` focus ring, announced error block, accent submit).
 *
 * After a submit the neutral "sent" line appears and the form stays, so a
 * mistyped address can simply be corrected and sent again. The line is a
 * `role="status"` in the `success` token with a ✓ — the error block's recipe
 * (tinted surface, icon + text), so the meaning survives without colour.
 */
export function ForgotPasswordForm() {
  const { t } = useI18n();
  const [state, formAction, pending] = useActionState(requestPasswordResetAction, initialState);

  const fieldClass =
    "min-h-11 w-full rounded-md bg-card px-sm py-xs type-body text-ink outline-none placeholder:text-muted interactive";

  return (
    <div className="flex flex-col gap-lg">
      <header className="flex flex-col gap-2xs text-center">
        <h1 className="type-title text-ink">{t("forgotPassword.title")}</h1>
        <p className="type-body text-muted">{t("forgotPassword.subtitle")}</p>
      </header>

      <form action={formAction} className="flex w-full flex-col gap-md">
        <label className="flex flex-col gap-2xs">
          <span className="type-label text-muted">{t("login.identifier")}</span>
          <input
            name="email"
            type="text"
            required
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            dir="ltr"
            className={`${fieldClass} text-start`}
          />
        </label>

        {state.sent ? (
          <p
            role="status"
            className="flex items-start gap-xs rounded-md bg-success/10 px-sm py-xs type-label text-success"
          >
            <CheckIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
            <span>{t("forgotPassword.sent")}</span>
          </p>
        ) : null}

        {state.phone ? (
          <p
            role="status"
            className="flex items-start gap-xs rounded-md bg-warning/10 px-sm py-xs type-label text-ink"
          >
            <InfoIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
            <span>{t("forgotPassword.phoneNoReset")}</span>
          </p>
        ) : null}

        {state.error ? (
          <p
            role="alert"
            className="flex items-start gap-xs rounded-md bg-danger/10 px-sm py-xs type-label text-danger"
          >
            <InfoIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
            <span>{t(state.error)}</span>
          </p>
        ) : null}

        <button
          type="submit"
          disabled={pending}
          className="min-h-11 w-full rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]"
        >
          {pending ? t("forgotPassword.sending") : t("forgotPassword.submit")}
        </button>
      </form>

      <Link
        href="/login"
        className="text-center type-label text-muted underline-offset-4 hover:text-ink hover:underline"
      >
        {t("forgotPassword.backToLogin")}
      </Link>
    </div>
  );
}
