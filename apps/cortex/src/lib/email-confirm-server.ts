import "server-only";

/**
 * Server side of "confirm your email within 7 days" (ARCHITECTURE.md #59; the
 * rules are in lib/email-confirm.ts).
 *
 * THE EMAIL: a GoTrue magic link (`signInWithOtp`, `shouldCreateUser: false`),
 * whose template must build `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=magiclink`
 * — the /confirm door. Opening it proves the mailbox; /confirm then calls
 * markEmailConfirmed. It does not change the session of the browser that asked.
 */
import { createNativeDbClient } from "@platform/db";
import { createCortexAdminClient } from "@/lib/supabase/admin";
import { getBaseUrl } from "@/lib/base-url";
import { EMAIL_CONFIRM_ENABLED, EMAIL_CONFIRM_KEY, emailConfirmSince } from "@/lib/email-confirm";
import { isInternalStaffEmail } from "@/lib/staff-email";

export type SendResult = "sent" | "rateLimited" | "failed";

/** Email the confirmation link. A throwaway client: no cookies are touched. */
export async function sendEmailConfirmation(email: string): Promise<SendResult> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return "failed";
  // Stateless (no storage adapter): no session, no cookies.
  const client = createNativeDbClient(url, key);
  const { error } = await client.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: `${await getBaseUrl()}/confirm` },
  });
  if (!error) return "sent";
  const m = `${error.code ?? ""} ${error.message}`.toLowerCase();
  if (m.includes("rate") || m.includes("seconds") || error.status === 429) return "rateLimited";
  console.error("sendEmailConfirmation failed", error.code, error.message);
  return "failed";
}

/**
 * Right after a self-service signup: stamp the account and send the link. Does
 * nothing while the feature is off or for the internal staff domain. Never
 * throws — signup must not fail because of it (the user can resend later).
 */
export async function startEmailConfirmation(userId: string, email: string): Promise<void> {
  if (!EMAIL_CONFIRM_ENABLED || isInternalStaffEmail(email)) return;
  try {
    const admin = createCortexAdminClient();
    const res = await admin.auth.admin.updateUserById(userId, {
      app_metadata: { [EMAIL_CONFIRM_KEY]: new Date().toISOString() },
    });
    if (res.error) {
      console.error("startEmailConfirmation (stamp)", res.error.message);
      return;
    }
    await sendEmailConfirmation(email);
  } catch (e) {
    console.error("startEmailConfirmation", e instanceof Error ? e.message : e);
  }
}

/** Clear the key (the user proved the mailbox). True when nothing is left to do. */
export async function markEmailConfirmed(user: {
  id: string;
  email?: string | null;
  app_metadata?: Record<string, unknown> | null;
}): Promise<boolean> {
  if (!emailConfirmSince(user)) return true;
  const res = await createCortexAdminClient().auth.admin.updateUserById(user.id, {
    app_metadata: { [EMAIL_CONFIRM_KEY]: null },
  });
  if (res.error) console.error("markEmailConfirmed", res.error.message);
  return !res.error;
}
