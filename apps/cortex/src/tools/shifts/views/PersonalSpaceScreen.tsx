"use client";

/**
 * The shifts tool opened in the user's PERSONAL space (org kind 'personal').
 * Shifts only make sense inside a business with employees, so instead of empty
 * manager screens this explains it and links to "create a business"
 * (Profile → Organizations). Shown to everyone, manager or not (stage 3).
 */
import Link from "next/link";
import { useI18n } from "@/i18n";
import { EmptyCard, ToolHeader } from "./shared";

const CREATE_BUSINESS_HREF = "/profile/s/organizations";

export function PersonalSpaceScreen() {
  const { t } = useI18n();
  return (
    <>
      <ToolHeader title={t("shifts.name")} />
      <EmptyCard
        titleKey="shifts.personalTitle"
        hintKey="shifts.personalBody"
        action={
          <div className="flex flex-col items-center gap-sm">
            <Link
              href={CREATE_BUSINESS_HREF}
              className="flex min-h-11 items-center rounded-pill bg-app-coral px-lg type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
            >
              {t("shifts.personalCreate")}
            </Link>
            <p className="max-w-[28ch] type-caption text-muted">{t("shifts.personalSwitch")}</p>
          </div>
        }
      />
    </>
  );
}
