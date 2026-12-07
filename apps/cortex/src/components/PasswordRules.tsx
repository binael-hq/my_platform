"use client";

/**
 * The live password checklist shown under a "new password" field. Each
 * requirement of {@link PASSWORD_RULES} gets a green ✓ the moment it is met, and
 * a muted dot until then. The rule itself lives in lib/password-rules.ts (shared
 * with the server), so this list can never drift from what the server enforces.
 *
 * Accessibility: a plain list with a visually-hidden "met / not met" word per
 * item, and `aria-live="polite"` so screen readers hear progress without being
 * interrupted on every keystroke.
 */
import { CheckIcon } from "@/components/icons";
import { useI18n } from "@/i18n";
import { PASSWORD_RULES, checkPasswordRules } from "@/lib/password-rules";

export function PasswordRules({ password }: { password: string }) {
  const { t } = useI18n();
  const met = checkPasswordRules(password);

  return (
    <ul aria-live="polite" className="flex flex-col gap-2xs" data-testid="password-rules">
      {PASSWORD_RULES.map(({ key }) => {
        const ok = met[key];
        return (
          <li
            key={key}
            data-met={ok ? "true" : "false"}
            className={`flex items-center gap-xs type-caption ${ok ? "text-success" : "text-muted"}`}
          >
            {ok ? (
              <CheckIcon width={16} height={16} aria-hidden className="shrink-0" />
            ) : (
              <span aria-hidden className="flex h-4 w-4 shrink-0 items-center justify-center">
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
              </span>
            )}
            <span>{t(`password.${key}`)}</span>
            <span className="sr-only">{ok ? t("password.met") : t("password.notMet")}</span>
          </li>
        );
      })}
    </ul>
  );
}
