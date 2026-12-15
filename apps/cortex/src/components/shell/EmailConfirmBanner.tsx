"use client";

/**
 * "Confirm your email" reminder strip (ARCHITECTURE.md #59). Renders NOTHING
 * (and makes no request) unless NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED=true.
 *
 * Reads the signed-in user once through the browser client (its own
 * app_metadata — the same `getUser()` the server uses). Shown only while the
 * account has something to confirm and is still inside its 7 days (past them,
 * requireSession() already holds it on /verify-email). Never for an employee
 * added by phone (lib/email-confirm.ts). Taps through to /verify-email.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/i18n";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { EMAIL_CONFIRM_ENABLED, emailConfirmDaysLeft } from "@/lib/email-confirm";

export function EmailConfirmBanner() {
  const { t } = useI18n();
  const [daysLeft, setDaysLeft] = useState<number | null>(null);

  useEffect(() => {
    if (!EMAIL_CONFIRM_ENABLED) return;
    let alive = true;
    createSupabaseBrowserClient()
      .auth.getUser()
      .then(({ data }) => {
        if (alive) setDaysLeft(emailConfirmDaysLeft(data.user));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!EMAIL_CONFIRM_ENABLED || daysLeft === null || daysLeft === 0) return null;
  return (
    <Link
      href="/verify-email"
      data-testid="email-confirm-banner"
      className="mx-md mb-xs flex items-center justify-between gap-sm rounded-md bg-warning/10 px-sm py-xs type-label text-ink interactive"
    >
      <span>{t("emailConfirm.banner").replace("{days}", String(daysLeft))}</span>
      <span className="shrink-0 text-accent">{t("emailConfirm.bannerAction")}</span>
    </Link>
  );
}
