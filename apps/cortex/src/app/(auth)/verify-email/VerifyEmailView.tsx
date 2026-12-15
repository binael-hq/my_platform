"use client";

/**
 * Body of /verify-email (#59): what to do, "send the link again", sign out.
 * Also the target of the reminder strip in the app (then `daysLeft` > 0 and a
 * "continue to the app" link is offered).
 */
import { useState, useTransition } from "react";
import Link from "next/link";
import { useI18n, type MessageKey } from "@/i18n";
import { signOutAction } from "@/app/(app)/profile/actions";
import { resendEmailConfirmationAction } from "./actions";

export function VerifyEmailView({ email, daysLeft }: { email: string; daysLeft: number }) {
  const { t } = useI18n();
  const [sending, start] = useTransition();
  const [result, setResult] = useState<{ key: MessageKey; ok: boolean } | null>(null);

  const resend = () =>
    start(async () => {
      try {
        const r = await resendEmailConfirmationAction();
        setResult(
          r === "sent" || r === "nothing"
            ? { key: "emailConfirm.sent", ok: true }
            : r === "rateLimited"
              ? { key: "emailConfirm.rateLimited", ok: false }
              : { key: "emailConfirm.failed", ok: false },
        );
      } catch {
        setResult({ key: "emailConfirm.failed", ok: false });
      }
    });

  return (
    <div className="flex w-full flex-col gap-md text-center">
      <h1 className="type-title text-ink">{t("emailConfirm.title")}</h1>
      <p className="type-body text-muted">
        {(daysLeft > 0 ? t("emailConfirm.bodyGrace") : t("emailConfirm.bodyRequired")).replace(
          "{days}",
          String(daysLeft),
        )}
      </p>
      <p className="type-heading text-ink" dir="ltr">
        {email}
      </p>
      <button
        type="button"
        onClick={resend}
        disabled={sending}
        className="min-h-11 w-full rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]"
      >
        {sending ? t("emailConfirm.sending") : t("emailConfirm.resend")}
      </button>
      {result ? (
        <p
          role={result.ok ? "status" : "alert"}
          className={`type-label ${result.ok ? "text-success" : "text-danger"}`}
        >
          {t(result.key)}
        </p>
      ) : null}
      {daysLeft > 0 ? (
        <Link href="/" className="type-label text-accent interactive">
          {t("emailConfirm.continue")}
        </Link>
      ) : null}
      <form action={signOutAction} className="flex justify-center">
        <button type="submit" className="type-label text-muted interactive">
          {t("session.signOut")}
        </button>
      </form>
    </div>
  );
}
