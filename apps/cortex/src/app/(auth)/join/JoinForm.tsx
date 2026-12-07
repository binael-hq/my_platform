"use client";

import Link from "next/link";
import { useFormStatus } from "react-dom";
import { useI18n } from "@/i18n";
import { redeemJoinLinkAction } from "./actions";

function SubmitButton() {
  const { t } = useI18n();
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-11 w-full rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]"
    >
      {pending ? t("join.continuing") : t("join.continue")}
    </button>
  );
}

/** The /join screen: one "Continue" button that redeems the link (see page.tsx). */
export function JoinForm({ tokenHash }: { tokenHash: string }) {
  const { t } = useI18n();

  if (!tokenHash) {
    return (
      <div className="flex flex-col gap-lg text-center">
        <p className="type-body text-muted">{t("join.invalid")}</p>
        <Link href="/login" className="type-label text-accent underline-offset-4 hover:underline">
          {t("join.toLogin")}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-lg">
      <header className="flex flex-col gap-2xs text-center">
        <h1 className="type-title text-ink">{t("join.title")}</h1>
        <p className="type-body text-muted">{t("join.subtitle")}</p>
      </header>
      <form action={redeemJoinLinkAction} className="flex w-full flex-col gap-md">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <SubmitButton />
      </form>
    </div>
  );
}
