/**
 * "Confirm your email" (ARCHITECTURE.md #59) — where requireSession() sends a
 * self-signup that is past its 7 days without opening the confirmation link.
 *
 * IDENTITY-ONLY, like /set-password: it is where requireSession() SENDS you, so
 * calling it here would loop. It reads the caller's own user (getCurrentUser,
 * a fresh server read) and nothing else. No session → /login. Nothing to confirm
 * (feature off, already confirmed, a phone employee) → Home.
 */
import { redirect } from "next/navigation";
import { getCurrentUser } from "@platform/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { emailConfirmSince, emailConfirmDaysLeft } from "@/lib/email-confirm";
import { VerifyEmailView } from "./VerifyEmailView";

export default async function VerifyEmailPage() {
  const supabase = await createSupabaseServerClient();
  const user = supabase ? await getCurrentUser(supabase) : null;
  if (!user) redirect("/login");
  if (!emailConfirmSince(user)) redirect("/");
  return <VerifyEmailView email={user.email ?? ""} daysLeft={emailConfirmDaysLeft(user) ?? 0} />;
}
