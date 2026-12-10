"use client";

/**
 * "שינוי אימייל" in My account (ARCHITECTURE.md #57). The new address, the
 * password, then GoTrue sends a confirmation link to the NEW address; the email
 * changes only when that link is opened. A pending change (`new_email`) is shown
 * until then; a successful confirmation lands back here with a notice. Hidden for
 * an employee added by phone (AccountView), and refused on the server too.
 */
import { useActionState, useState } from "react";
import { CheckIcon, InfoIcon } from "@/components/icons";
import { PasswordInput } from "@/components/PasswordInput";
import { ListSection } from "@/components/profile/SettingsList";
import { useI18n } from "@/i18n";
import { requestEmailChangeAction, type ChangeEmailState } from "./actions";
import type { EmailChangeContext } from "./AccountView";

const initial: ChangeEmailState = { error: null, sentTo: null };

function Notice({ tone, text }: { tone: "ok" | "info" | "error"; text: string }) {
  const cls =
    tone === "ok"
      ? "bg-success/10 text-success"
      : tone === "error"
        ? "bg-danger/10 text-danger"
        : "bg-accent/10 text-ink";
  const Icon = tone === "ok" ? CheckIcon : InfoIcon;
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-xs rounded-md px-sm py-xs type-label ${cls}`}
    >
      <Icon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
      <span>{text}</span>
    </p>
  );
}

export function ChangeEmailSection({ email, change }: { email: string; change: EmailChangeContext }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [state, formAction, pending] = useActionState(
    async (prev: ChangeEmailState, formData: FormData) => {
      const next = await requestEmailChangeAction(prev, formData);
      if (next.sentTo) {
        setOpen(false);
        setNewEmail("");
        setPassword("");
      }
      return next;
    },
    initial,
  );

  const waitingFor = state.sentTo ?? change.pendingEmail;
  const fieldClass =
    "min-h-11 w-full rounded-md bg-card px-sm py-xs type-body text-ink outline-none placeholder:text-muted interactive text-start";

  return (
    <ListSection title={t("account.sectionEmail")}>
      <div className="flex w-full flex-col gap-md px-2xs pt-xs">
        {change.confirmed && !waitingFor ? (
          <Notice tone="ok" text={t("account.emailConfirmed").replace("{email}", email)} />
        ) : null}
        {waitingFor ? (
          <Notice tone="info" text={t("account.emailPending").replace("{email}", waitingFor)} />
        ) : null}

        {!open ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="min-h-11 w-full rounded-md bg-accent/15 px-md py-xs type-heading text-accent interactive touch-manipulation motion-safe:active:scale-[0.97]"
          >
            {waitingFor ? t("account.emailOpenAgain") : t("account.emailOpen")}
          </button>
        ) : (
          <form action={formAction} className="flex w-full flex-col gap-md">
            <input type="hidden" name="username" autoComplete="username" value={email} />
            <p className="type-label text-muted">{t("account.emailHint")}</p>
            <label className="flex flex-col gap-2xs">
              <span className="type-label text-muted">{t("account.newEmail")}</span>
              <input
                type="email"
                name="newEmail"
                required
                dir="ltr"
                autoComplete="email"
                inputMode="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className={fieldClass}
              />
            </label>
            <label className="flex flex-col gap-2xs">
              <span className="type-label text-muted">{t("account.emailPassword")}</span>
              <PasswordInput
                name="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass}
              />
            </label>

            {state.error ? <Notice tone="error" text={t(state.error)} /> : null}

            <div className="flex flex-col gap-xs">
              <button
                type="submit"
                disabled={pending || newEmail.trim().length === 0 || password.length === 0}
                className="min-h-11 w-full rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]"
              >
                {pending ? t("account.emailSending") : t("account.emailSubmit")}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="min-h-11 w-full rounded-md px-md py-xs type-label text-muted interactive"
              >
                {t("account.emailCancel")}
              </button>
            </div>
          </form>
        )}
      </div>
    </ListSection>
  );
}
