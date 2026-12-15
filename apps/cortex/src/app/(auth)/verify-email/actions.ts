"use server";

import { getCurrentUser } from "@platform/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { emailConfirmSince } from "@/lib/email-confirm";
import { sendEmailConfirmation, type SendResult } from "@/lib/email-confirm-server";

/**
 * Send the "confirm your email" link again (#59) — to the caller's OWN address,
 * read on the server (never from the browser), and only while there is
 * something to confirm. GoTrue rate-limits it (one per minute per address).
 */
export async function resendEmailConfirmationAction(): Promise<SendResult | "nothing"> {
  const supabase = await createSupabaseServerClient();
  const user = supabase ? await getCurrentUser(supabase) : null;
  if (!user?.email || !emailConfirmSince(user)) return "nothing";
  return sendEmailConfirmation(user.email);
}
