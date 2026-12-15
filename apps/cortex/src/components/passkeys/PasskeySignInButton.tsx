"use client";

/**
 * "Sign in with fingerprint" under the login form (#50). Renders NOTHING unless
 * NEXT_PUBLIC_PASSKEYS_ENABLED=true AND this device has a built-in authenticator.
 *
 * On success the browser client has written the session cookies; a full page
 * load to "/" lets the server read them (the same landing as a password login),
 * and every page's own guard takes it from there (forced set-password included).
 * Closing the system prompt is silent; any other failure shows one calm line and
 * the password form keeps working.
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n";
import { InfoIcon } from "@/components/icons";
import { PASSKEYS_ENABLED, deviceSupportsPasskeys, signInWithPasskey } from "@/lib/passkeys";
import { loginPathWithNext } from "@/lib/post-auth-next";

/**
 * `next` (#53, already sanitised by the login page): "/" lands on "/" as before.
 * Any other `next` goes through `/login?next=…` — now signed in, the login page's
 * server guard sends them on (to the forced set-password screen first, carrying
 * `next`, when the account has no password yet), so this client never decides it.
 */
export function PasskeySignInButton({ next = "/" }: { next?: string }) {
  const { t } = useI18n();
  const [supported, setSupported] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!PASSKEYS_ENABLED) return;
    let live = true;
    void deviceSupportsPasskeys().then((ok) => {
      if (live) setSupported(ok);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!PASSKEYS_ENABLED || !supported) return null;

  async function onClick() {
    setFailed(false);
    setPending(true);
    const res = await signInWithPasskey();
    if (res.ok) {
      window.location.assign(next === "/" ? "/" : loginPathWithNext(next));
      return;
    }
    setPending(false);
    if (!res.cancelled) setFailed(true);
  }

  return (
    <div className="flex w-full flex-col gap-sm">
      <button
        type="button"
        onClick={() => void onClick()}
        disabled={pending}
        className="min-h-11 w-full rounded-md bg-card px-md py-xs type-heading text-ink interactive touch-manipulation motion-safe:active:scale-[0.97]"
      >
        {pending ? t("passkeys.signingIn") : t("passkeys.signIn")}
      </button>
      {failed ? (
        <p role="alert" className="flex items-start gap-xs rounded-md bg-danger/10 px-sm py-xs type-label text-danger">
          <InfoIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
          <span>{t("passkeys.signInFailed")}</span>
        </p>
      ) : null}
    </div>
  );
}
