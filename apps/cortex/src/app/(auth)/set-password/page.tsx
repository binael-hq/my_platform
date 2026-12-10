/**
 * Set-password — the destination of the recovery link (via /confirm).
 *
 * PROTECTED, unlike /login: you reach it only WITH a session, because /confirm's
 * verifyOtp just wrote one. It does not call requireSession() (that would demand
 * an ORGANIZATION and redirect a brand-new, org-less recovering user to
 * /no-organization) — it needs only "is there a user", so it does the lighter
 * getUser check itself. No user -> /login.
 *
 * Renders in the bare `(auth)` layout (wordmark + centred column, no app shell),
 * exactly like /login. A server component with a client form child — the same
 * split /login uses: the form needs `useActionState`/`useI18n`, the guard needs
 * the server.
 */
import { redirect } from "next/navigation";
import { getCurrentUser } from "@platform/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeRelativePath } from "@/lib/safe-next";
import { mustSetPassword } from "@/lib/pending-password";
import { GOOGLE_AUTH_ENABLED } from "@/lib/google-auth";
import { SetPasswordForm } from "./SetPasswordForm";

export default async function SetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; required?: string; google?: string }>;
}) {
  const supabase = await createSupabaseServerClient();
  const user = supabase ? await getCurrentUser(supabase) : null;
  if (!user) redirect("/login");

  // Where to go after setting (or skipping) the password. Same sanitize rule as
  // /confirm, default "/" — the invite chain passes "/tools/questionnaire". The
  // action re-sanitises the form's copy (never trust the client); this pre-sanitised
  // value seeds the hidden field and the skip link.
  const { next: rawNext, required, google } = await searchParams;
  const next = safeRelativePath(rawNext ?? null, "/");

  // `required=1` — the staff first-login link (/join): the employee has no known
  // password yet, so the skip link is hidden. UX only, not a security gate: the
  // session is the employee's own either way.
  // Also forced for any account still flagged "pending password", whatever the URL
  // says — the skip would only bounce them back here (requireSession).
  return (
    <SetPasswordForm
      next={next}
      required={required === "1" || mustSetPassword(user)}
      googleError={
        !GOOGLE_AUTH_ENABLED ? null : google === "mismatch" ? "mismatch" : google === "failed" ? "failed" : null
      }
    />
  );
}
