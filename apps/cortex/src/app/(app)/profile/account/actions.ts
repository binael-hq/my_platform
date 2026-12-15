"use server";

import { revalidatePath } from "next/cache";
import { signIn } from "@platform/auth";
import { getActingUser } from "@/lib/acting-user";
import { requireSession } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createCortexAdminClient } from "@/lib/supabase/admin";
import { DELETION_REQUESTED_KEY, deletionRequestedAt } from "@/lib/account-deletion";
import { setPasswordClearingPendingFlag } from "@/lib/pending-password-server";
import { isPasswordStrong } from "@/lib/password-rules";
import { getBaseUrl } from "@/lib/base-url";
import { isInternalStaffEmail } from "@/lib/staff-email";
import type { MessageKey } from "@/i18n";

export interface ChangePasswordState {
  /** An `account.*` i18n key, or null. NEVER a raw server message. */
  error: MessageKey | null;
  /** True after a successful change — the form shows the success line and clears. */
  done: boolean;
}

/**
 * Change the signed-in user's password — only after proving the CURRENT one.
 *
 * A live session alone is not enough: an unlocked phone left on the table must
 * not let someone lock the owner out. So we re-check the current password with
 * a real sign-in for the session's own email (never an email from the form),
 * and only then call `updateUser`. That sign-in also refreshes the session,
 * which satisfies GoTrue's "recently signed in" rule if "secure password
 * change" is ever switched on.
 *
 * Validation mirrors the form (the shared password rule, the two new entries
 * match, new ≠ current):
 * the client gates the button for UX; the server never trusts that gate.
 */
export async function changePasswordAction(
  _prev: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const currentPassword = String(formData.get("currentPassword") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (!isPasswordStrong(newPassword)) return { error: "password.weak", done: false };
  if (newPassword !== confirmPassword) return { error: "account.mismatch", done: false };
  if (currentPassword.length === 0) return { error: "account.wrongCurrent", done: false };
  if (newPassword === currentPassword) return { error: "account.samePassword", done: false };

  // The access boundary: no session → /login (requireSession redirects).
  await requireSession();

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "account.notConfigured", done: false };

  const user = await getActingUser(supabase);
  const email = user?.email;
  if (!user || !email) return { error: "account.failed", done: false };

  // Step 1 — prove the current password.
  const check = await signIn(supabase, email, currentPassword);
  if (check.error) {
    const m = check.error.toLowerCase();
    const wrong = m.includes("invalid login credentials") || m.includes("invalid credentials");
    if (!wrong) console.error("changePasswordAction (verify) failed", check.error);
    return { error: wrong ? "account.wrongCurrent" : "account.failed", done: false };
  }

  // Step 2 — only now, set the new one.
  //   Same helper as /set-password, so a (normally unreachable — requireSession
  //   sends flagged users to /set-password) staff "no password yet" flag is also
  //   cleared here, in the safe order.
  const result = await setPasswordClearingPendingFlag(supabase, user, newPassword);
  if (!result.ok) {
    if (result.stage === "password") {
      if (result.code === "same_password") return { error: "account.samePassword", done: false };
      // GoTrue refused this password (nothing saved) — the same mapping and the
      // same message as /set-password, so both screens answer alike.
      if (result.code === "weak_password" || result.code === "validation_failed") {
        return { error: "password.weak", done: false };
      }
    }
    console.error("changePasswordAction (update) failed", result.stage);
    return { error: "account.failed", done: false };
  }

  return { error: null, done: true };
}

export interface DeleteAccountState {
  /** An `account.*` i18n key, or null. NEVER a raw server message. */
  error: MessageKey | null;
}

/** ai_log row for a deletion request / cancel (ai_log.org_id is NOT NULL: the active org). */
async function auditDeletion(
  admin: ReturnType<typeof createCortexAdminClient>,
  session: { userId: string; orgId: string },
  intent: "account.deletion_requested" | "account.deletion_cancelled",
  result: Record<string, unknown>,
): Promise<boolean> {
  const res = await admin.from("ai_log").insert({
    user_id: session.userId,
    org_id: session.orgId,
    intent,
    input: {},
    result,
  });
  if (res.error) console.error("account deletion (ai_log)", res.error.message);
  return !res.error;
}

/**
 * Ask for the account to be deleted in DELETION_GRACE_DAYS (ARCHITECTURE.md #63)
 * — only after proving the password, exactly like changePasswordAction (a live
 * session on an unlocked phone is not enough). Nothing is deleted: the request
 * is stamped in app_metadata (service role only), audited first, and the user
 * can still sign in and cancel. The page re-reads (revalidatePath) and shows the
 * pending state.
 */
export async function requestAccountDeletionAction(
  _prev: DeleteAccountState,
  formData: FormData,
): Promise<DeleteAccountState> {
  const password = String(formData.get("password") ?? "");
  if (password.length === 0) return { error: "account.deleteWrongPassword" };

  const session = await requireSession();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "account.notConfigured" };
  const user = await getActingUser(supabase);
  const email = user?.email;
  if (!user || !email) return { error: "account.deleteFailed" };
  // Already pending: nothing to do — the page shows the pending state.
  if (deletionRequestedAt(user)) {
    revalidatePath("/profile/account");
    return { error: null };
  }

  const check = await signIn(supabase, email, password);
  if (check.error) {
    const m = check.error.toLowerCase();
    const wrong = m.includes("invalid login credentials") || m.includes("invalid credentials");
    if (!wrong) console.error("requestAccountDeletionAction (verify) failed", check.error);
    return { error: wrong ? "account.deleteWrongPassword" : "account.deleteFailed" };
  }

  let admin;
  try {
    admin = createCortexAdminClient();
  } catch {
    return { error: "account.notConfigured" };
  }
  const requestedAt = new Date().toISOString();
  // Audit BEFORE the change: no audit row → no request.
  if (!(await auditDeletion(admin, session, "account.deletion_requested", { requestedAt }))) {
    return { error: "account.deleteFailed" };
  }
  const res = await admin.auth.admin.updateUserById(user.id, {
    app_metadata: { [DELETION_REQUESTED_KEY]: requestedAt },
  });
  if (res.error) {
    console.error("requestAccountDeletionAction (update) failed", res.error.message);
    return { error: "account.deleteFailed" };
  }
  revalidatePath("/profile/account");
  return { error: null };
}

/** Cancel a pending deletion request. No password: signing in is proof enough
 * to KEEP an account (the safe direction). Audited. */
export async function cancelAccountDeletionAction(): Promise<{ ok: boolean }> {
  const session = await requireSession();
  const supabase = await createSupabaseServerClient();
  const user = supabase ? await getActingUser(supabase) : null;
  if (!user) return { ok: false };
  if (!deletionRequestedAt(user)) {
    revalidatePath("/profile/account");
    return { ok: true };
  }
  let admin;
  try {
    admin = createCortexAdminClient();
  } catch {
    return { ok: false };
  }
  const res = await admin.auth.admin.updateUserById(user.id, {
    app_metadata: { [DELETION_REQUESTED_KEY]: null },
  });
  if (res.error) {
    console.error("cancelAccountDeletionAction failed", res.error.message);
    return { ok: false };
  }
  // After the change: a failed audit must not keep an account marked for deletion.
  await auditDeletion(admin, session, "account.deletion_cancelled", {});
  revalidatePath("/profile/account");
  return { ok: true };
}

export interface ChangeEmailState {
  /** An `account.*` i18n key, or null. NEVER a raw server message. */
  error: MessageKey | null;
  /** The address a confirmation link was sent to, after a successful request. */
  sentTo: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Ask to change the sign-in email (ARCHITECTURE.md #69). The address changes
 * ONLY after the link sent to the NEW address is opened (GoTrue's email change;
 * with "secure email change" on, the old address must confirm too). Until then
 * nothing changes and the user keeps signing in with the old address.
 *
 * Not for an employee added by phone (#48): their internal address is their
 * phone, not a mailbox — refused here, the section is hidden for them too.
 * The password is proven first, as for every account change here. The link
 * lands on /confirm (type=email_change), which returns to this screen.
 */
export async function requestEmailChangeAction(
  _prev: ChangeEmailState,
  formData: FormData,
): Promise<ChangeEmailState> {
  const newEmail = String(formData.get("newEmail") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  await requireSession();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "account.notConfigured", sentTo: null };
  const user = await getActingUser(supabase);
  const email = user?.email;
  if (!user || !email) return { error: "account.emailFailed", sentTo: null };
  if (isInternalStaffEmail(email)) return { error: "account.emailPhoneNotAllowed", sentTo: null };

  if (!EMAIL_RE.test(newEmail) || isInternalStaffEmail(newEmail)) {
    return { error: "account.emailInvalid", sentTo: null };
  }
  if (newEmail === email.toLowerCase()) return { error: "account.emailSame", sentTo: null };
  if (password.length === 0) return { error: "account.deleteWrongPassword", sentTo: null };

  const check = await signIn(supabase, email, password);
  if (check.error) {
    const m = check.error.toLowerCase();
    const wrong = m.includes("invalid login credentials") || m.includes("invalid credentials");
    if (!wrong) console.error("requestEmailChangeAction (verify) failed", check.error);
    return { error: wrong ? "account.deleteWrongPassword" : "account.emailFailed", sentTo: null };
  }

  const { error } = await supabase.auth.updateUser(
    { email: newEmail },
    { emailRedirectTo: `${await getBaseUrl()}/confirm` },
  );
  if (error) {
    const m = `${error.code ?? ""} ${error.message}`.toLowerCase();
    if (m.includes("email_exists") || m.includes("already been registered")) {
      return { error: "account.emailTaken", sentTo: null };
    }
    if (m.includes("rate") || m.includes("too many")) return { error: "account.emailRateLimited", sentTo: null };
    console.error("requestEmailChangeAction (update) failed", error.code, error.message);
    return { error: "account.emailFailed", sentTo: null };
  }
  revalidatePath("/profile/account");
  return { error: null, sentTo: newEmail };
}
