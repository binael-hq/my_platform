"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { useI18n } from "@/i18n";
import { InfoIcon } from "@/components/icons";
import { PasswordInput } from "@/components/PasswordInput";
import { PasswordRules } from "@/components/PasswordRules";
import { isPasswordStrong } from "@/lib/password-rules";
import { signOutAction } from "@/app/(app)/profile/actions";
import { GoogleButton } from "@/components/GoogleButton";
import { setPasswordAction, type SetPasswordState } from "./actions";

const initialState: SetPasswordState = { error: null };

/**
 * The set-password form — styled exactly like {@link LoginForm} (same field
 * recipe, the same `.interactive` opt-in for a visible keyboard focus ring, the
 * same announced error block). Two password fields; the password is `dir="ltr"`
 * inside the RTL page because a password is not Hebrew text.
 *
 * VALIDATION IS TWO-LAYERED. The fields are controlled so the client checks —
 * the shared password rule (lib/password-rules.ts, shown live as a checklist)
 * and the two entries matching — gate the submit button without a server
 * round-trip. The server action re-checks both regardless (never trust the
 * client); its `state.error` covers what the client cannot see (no session, a
 * GoTrue failure, no env).
 */
export function SetPasswordForm({
  next,
  required = false,
  googleError = null,
}: {
  next: string;
  required?: boolean;
  /** Back from /google-linked after a failed or refused link (ARCHITECTURE.md #49).
   * Always null while the feature is off. */
  googleError?: "failed" | "mismatch" | null;
}) {
  const { t } = useI18n();
  const [state, formAction, pending] = useActionState(setPasswordAction, initialState);
  // Saved: leave with a FULL page load (ARCHITECTURE.md #81, as login's #78) —
  // a landing that redirects again on the server crashed Next's client router.
  // `to` is the server-sanitised `next`. `replace`: this screen does not stay in
  // history.
  const leaving = Boolean(state.to);
  useEffect(() => {
    if (state.to) window.location.replace(state.to);
  }, [state.to]);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const rulesId = useId();

  // Live client validation. The rule checklist shows progress; `mismatch` only
  // shows once the confirm field has input; `invalid` gates the submit.
  const mismatch = confirmPassword.length > 0 && password !== confirmPassword;
  const invalid = !isPasswordStrong(password) || password !== confirmPassword;

  const fieldClass =
    "min-h-11 w-full rounded-md bg-card px-sm py-xs type-body text-ink outline-none placeholder:text-muted interactive";

  return (
    <div className="flex flex-col gap-lg">
      <header className="flex flex-col gap-2xs text-center">
        <h1 className="type-title text-ink">{t("setPassword.title")}</h1>
        <p className="type-body text-muted">{t("setPassword.subtitle")}</p>
      </header>

      <form action={formAction} className="flex w-full flex-col gap-md">
        {/* Where the action lands on success. Sanitised on the server (page +
            action); this is just the client-side carrier of that value. */}
        <input type="hidden" name="next" value={next} />
        <label className="flex flex-col gap-2xs">
          <span className="type-label text-muted">{t("setPassword.password")}</span>
          <PasswordInput
            name="password"
            required
            autoComplete="new-password"
            aria-describedby={rulesId}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={`${fieldClass} text-start`}
          />
        </label>
        <PasswordRules id={rulesId} password={password} />

        <label className="flex flex-col gap-2xs">
          <span className="type-label text-muted">{t("setPassword.confirm")}</span>
          <PasswordInput
            name="confirmPassword"
            required
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className={`${fieldClass} text-start`}
          />
        </label>

        {/* One error line, announced. Client checks take precedence (they are
            what the user can act on right now); the server key fills in the rest.
            Same `role="alert"` + icon recipe as the login form, so the meaning
            survives colour-blindness and a greyscale screen. */}
        {mismatch || state.error ? (
          <p
            role="alert"
            className="flex items-start gap-xs rounded-md bg-danger/10 px-sm py-xs type-label text-danger"
          >
            <InfoIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
            <span>{mismatch ? t("setPassword.mismatch") : state.error ? t(state.error) : ""}</span>
          </p>
        ) : null}

        <button
          type="submit"
          disabled={pending || leaving || invalid}
          className="min-h-11 w-full rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]"
        >
          {pending || leaving ? t("setPassword.saving") : t("setPassword.submit")}
        </button>
      </form>

      {/* QUIET SKIP (hidden when `required` — the staff first-login link) — the session is already live (confirm's verifyOtp wrote it),
          so going straight to `next` keeps the existing (temporary) password and
          drops the candidate onto the tool they were invited to. A plain, muted
          secondary action, never competing with the primary submit. */}
      {/* Forced mode only: instead of a password, link Google to this account
          (renders nothing while NEXT_PUBLIC_GOOGLE_AUTH_ENABLED is off). */}
      {required ? <GoogleButton mode="link" next={next} /> : null}
      {required && googleError ? (
        <p role="alert" className="type-label text-danger">
          {t(googleError === "mismatch" ? "google.mismatch" : "google.failed")}
        </p>
      ) : null}

      {required ? (
        // Forced mode: no skip — but the user can always sign out (the only other
        // way off this screen; signOutAction does not go through requireSession).
        <form action={signOutAction} className="flex justify-center">
          <button
            type="submit"
            className="type-label text-muted underline-offset-4 hover:text-ink hover:underline interactive"
          >
            {t("session.signOut")}
          </button>
        </form>
      ) : (
        // A plain <a>: skipping is also a FULL page load (#81), for the same
        // reason as saving — `next` may redirect again on the server.
        <a
          href={next}
          className="text-center type-label text-muted underline-offset-4 hover:text-ink hover:underline"
        >
          {t("setPassword.skipToAccount")}
        </a>
      )}
    </div>
  );
}
