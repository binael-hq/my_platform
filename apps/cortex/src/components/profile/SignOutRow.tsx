"use client";

/**
 * The destructive "sign out" settings row, used by the profile and "My account"
 * screens. It asks first (#48): signing out means the password is needed to get
 * back in. A phone-only employee (internal staff address) has no mailbox, so
 * their wording says a forgotten password needs a link from the manager; everyone
 * else is pointed at "Forgot password?" on the sign-in screen.
 *
 * A basic browser confirm, like the other confirmations in the profile flow.
 * Cancel => the form never submits and nothing happens.
 */
import { signOutAction } from "@/app/(app)/profile/actions";
import { ListAction } from "@/components/profile/SettingsList";
import { useI18n } from "@/i18n";
import { isInternalStaffEmail } from "@/lib/staff-email";

export function SignOutRow({ email }: { email: string }) {
  const { t } = useI18n();
  const message = isInternalStaffEmail(email) ? t("session.signOutConfirmPhone") : t("session.signOutConfirm");
  return (
    <form
      action={signOutAction}
      onSubmit={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      <ListAction label={t("session.signOut")} destructive />
    </form>
  );
}
