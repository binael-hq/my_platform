"use client";

/**
 * The ONE password field of the app: a normal `<input>` plus a small eye button
 * that shows / hides what was typed. Used by login, signup, set-password and
 * "My account", so every password field behaves the same.
 *
 * Every prop goes straight to the `<input>` (name, value, onChange,
 * autoComplete, required, minLength, className…) — only `type` is owned here.
 *
 * LAYOUT. A password is `dir="ltr"` text even in the RTL page, so the wrapper is
 * LTR too and the eye sits at the physical RIGHT, the end of the typed text —
 * the same place in Hebrew and English. The input gets end padding (`pe-11`) so
 * the text never runs under the button.
 *
 * ACCESSIBILITY. The button is `type="button"` (never submits the form), has a
 * translated label that says what a press will DO ("show" / "hide"), and
 * `aria-pressed` for its state. It comes AFTER the input in the DOM, so a
 * wrapping `<label>` still points at the input (its first labelable child).
 * `.interactive` gives it the shared hover / pressed / focus-ring treatment.
 */
import { useState, type InputHTMLAttributes } from "react";
import { EyeIcon, EyeOffIcon } from "@/components/icons";
import { useI18n } from "@/i18n";

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

export function PasswordInput({ className = "", ...inputProps }: PasswordInputProps) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);

  return (
    <div dir="ltr" className="relative w-full">
      <input
        {...inputProps}
        type={visible ? "text" : "password"}
        dir="ltr"
        className={`${className} pe-11`}
      />
      {/* The POSITIONING lives on this wrapper, not on the button: `.interactive`
          (globals.css, unlayered) sets `position: relative`, which beats the
          `absolute` utility — that is what used to drop the eye BELOW the field. */}
      <span className="absolute inset-y-0 end-0 flex w-11">
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? t("common.hidePassword") : t("common.showPassword")}
          aria-pressed={visible}
          className="flex w-full items-center justify-center rounded-md text-muted interactive touch-manipulation"
        >
          {visible ? <EyeOffIcon width={20} height={20} /> : <EyeIcon width={20} height={20} />}
        </button>
      </span>
    </div>
  );
}
