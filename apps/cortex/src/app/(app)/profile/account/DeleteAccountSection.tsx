"use client";

/**
 * "מחיקת חשבון" in My account (ARCHITECTURE.md #56). Two states:
 *   - No request: a destructive button opens a clear warning (what goes, the 30
 *     days to change your mind, and — for a manager of a business with other
 *     members — what happens to that business), a password field and the final
 *     button. The server re-checks the password.
 *   - Pending: the date it is due and "ביטול המחיקה".
 * After either action the server action revalidates the page, so the state shown
 * always comes from the server.
 */
import { useActionState, useState, useTransition } from "react";
import { InfoIcon } from "@/components/icons";
import { PasswordInput } from "@/components/PasswordInput";
import { ListSection } from "@/components/profile/SettingsList";
import { useI18n, type MessageKey } from "@/i18n";
import { DELETION_GRACE_DAYS } from "@/lib/account-deletion";
import {
  cancelAccountDeletionAction,
  requestAccountDeletionAction,
  type DeleteAccountState,
} from "./actions";
import type { DeletionContext } from "./AccountView";

const initial: DeleteAccountState = { error: null };

function ErrorLine({ text }: { text: string }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-xs rounded-md bg-danger/10 px-sm py-xs type-label text-danger"
    >
      <InfoIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
      <span>{text}</span>
    </p>
  );
}

export function DeleteAccountSection({ deletion }: { deletion: DeletionContext }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [state, formAction, pending] = useActionState(requestAccountDeletionAction, initial);
  const [cancelling, startCancel] = useTransition();
  const [cancelError, setCancelError] = useState<MessageKey | null>(null);

  const formatDay = (iso: string) =>
    new Intl.DateTimeFormat(locale === "he" ? "he-IL" : "en-GB", {
      dateStyle: "long",
      // Fixed zone: server render and browser must print the same text.
      timeZone: "Asia/Jerusalem",
    }).format(new Date(iso));

  if (deletion.requestedAt && deletion.dueAt) {
    return (
      <ListSection title={t("account.sectionDelete")}>
        <div className="flex flex-col gap-sm px-2xs pt-xs">
          <p
            role="status"
            className="flex items-start gap-xs rounded-md bg-danger/10 px-sm py-sm type-label text-danger"
          >
            <InfoIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
            <span>{t("account.deletePending").replace("{date}", formatDay(deletion.dueAt))}</span>
          </p>
          {cancelError ? <ErrorLine text={t(cancelError)} /> : null}
          <button
            type="button"
            disabled={cancelling}
            onClick={() =>
              startCancel(async () => {
                setCancelError(null);
                try {
                  const res = await cancelAccountDeletionAction();
                  if (!res.ok) setCancelError("account.deleteFailed");
                } catch {
                  setCancelError("account.deleteFailed");
                }
              })
            }
            className="min-h-11 w-full rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]"
          >
            {cancelling ? t("account.deleteCancelling") : t("account.deleteCancel")}
          </button>
        </div>
      </ListSection>
    );
  }

  const fieldClass =
    "min-h-11 w-full rounded-md bg-card px-sm py-xs type-body text-ink outline-none placeholder:text-muted interactive text-start";

  return (
    <ListSection title={t("account.sectionDelete")}>
      {!open ? (
        <div className="px-2xs pt-xs">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="min-h-11 w-full rounded-md bg-danger/10 px-md py-xs type-heading text-danger interactive touch-manipulation motion-safe:active:scale-[0.97]"
          >
            {t("account.deleteOpen")}
          </button>
        </div>
      ) : (
        <form action={formAction} className="flex w-full flex-col gap-md px-2xs pt-xs">
          <div className="flex flex-col gap-xs rounded-md bg-danger/10 px-sm py-sm">
            <p className="type-heading text-danger">{t("account.deleteWarnTitle")}</p>
            <p className="type-label text-ink">
              {t("account.deleteWarnBody").replace("{days}", String(DELETION_GRACE_DAYS))}
            </p>
            {deletion.businesses.length > 0 ? (
              <div className="flex flex-col gap-2xs" data-testid="delete-business-note">
                <p className="type-label text-ink">{t("account.deleteBusinessNote")}</p>
                <ul className="flex flex-col gap-2xs ps-md">
                  {deletion.businesses.map((b) => (
                    <li key={b.name} className="list-disc type-label text-ink">
                      {t(b.others === 1 ? "account.deleteBusinessItemOne" : "account.deleteBusinessItem")
                        .replace("{name}", b.name)
                        .replace("{count}", String(b.others))}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {deletion.sharedCount > 0 ? (
              <p className="type-label text-ink">
                {t("account.deleteSharedNote").replace("{count}", String(deletion.sharedCount))}
              </p>
            ) : null}
          </div>

          <label className="flex flex-col gap-2xs">
            <span className="type-label text-muted">{t("account.deletePassword")}</span>
            <PasswordInput
              name="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={fieldClass}
            />
          </label>

          {state.error ? <ErrorLine text={t(state.error)} /> : null}

          <div className="flex flex-col gap-xs">
            <button
              type="submit"
              disabled={pending || password.length === 0}
              className="min-h-11 w-full rounded-md bg-danger px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]"
            >
              {pending ? t("account.deleteSubmitting") : t("account.deleteSubmit")}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setPassword("");
              }}
              className="min-h-11 w-full rounded-md px-md py-xs type-label text-muted interactive"
            >
              {t("account.deleteKeep")}
            </button>
          </div>
        </form>
      )}
    </ListSection>
  );
}
