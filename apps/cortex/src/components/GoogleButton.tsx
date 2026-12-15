"use client";

/**
 * "המשך עם Google" (ARCHITECTURE.md #49). Renders NOTHING unless
 * `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` is "true" (lib/google-auth.ts).
 *
 *   mode "link"   — on the forced set-password screen: adds Google to the account
 *                   the user is already signed in to (from the manager's link).
 *                   Needs "manual linking" ON in Supabase.
 *   mode "signIn" — on the login screen: signs in with a Google identity that is
 *                   already linked to an account — or, for an address with no
 *                   account, creates one with a personal space (#58).
 *
 * Google always shows its account chooser (`prompt=select_account`, #58).
 *
 * Both leave for Google and come back to /google-linked, which exchanges the code
 * and — only after checking on the server that the account has a Google identity —
 * ends the first-login era. The browser client keeps the PKCE verifier in a cookie.
 */
import { useState } from "react";
import { useI18n } from "@/i18n";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { GOOGLE_AUTH_ENABLED, GOOGLE_RETURN_PATH } from "@/lib/google-auth";

export function GoogleButton({ mode, next = "/" }: { mode: "link" | "signIn"; next?: string }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!GOOGLE_AUTH_ENABLED) return null;

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    const supabase = createSupabaseBrowserClient();
    const redirectTo = `${window.location.origin}${GOOGLE_RETURN_PATH}?next=${encodeURIComponent(next)}`;
    // Always ask which Google account (#58): never pick one silently.
    const options = { redirectTo, queryParams: { prompt: "select_account" } };
    const { error } =
      mode === "link"
        ? await supabase.auth.linkIdentity({ provider: "google", options })
        : await supabase.auth.signInWithOAuth({ provider: "google", options });
    // On success the browser is already navigating to Google.
    if (error) {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-xs">
      <button
        type="button"
        onClick={() => void start()}
        disabled={busy}
        className="min-h-11 w-full rounded-md bg-card px-md py-xs type-heading text-ink interactive touch-manipulation disabled:opacity-60"
      >
        {t("google.continue")}
      </button>
      {failed ? (
        <p role="alert" className="type-label text-danger">
          {t("google.failed")}
        </p>
      ) : null}
    </div>
  );
}
