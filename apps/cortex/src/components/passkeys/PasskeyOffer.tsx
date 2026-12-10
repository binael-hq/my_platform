"use client";

/**
 * "Add fingerprint sign-in?" — a one-time card after the user is in the app (#50).
 * Renders NOTHING (and makes no request) unless NEXT_PUBLIC_PASSKEYS_ENABLED=true.
 *
 * Shown once per user per device, only when ALL hold: signed in, this device has a
 * built-in authenticator, and the user has no passkey yet. "Not now" or "Yes"
 * both remember the answer on this device (localStorage); the user can always add
 * one later from "My account" (where the card is not shown — that screen has its
 * own "add" button). Never for an account that must still choose a password, and
 * a user who already has a passkey elsewhere is not asked again on this device.
 */
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useI18n } from "@/i18n";
import {
  PASSKEYS_ENABLED,
  addPasskey,
  deviceSupportsPasskeys,
  listPasskeys,
  passkeyClient,
} from "@/lib/passkeys";
import { mustSetPassword } from "@/lib/pending-password";

const SEEN_PREFIX = "cortex.passkeyOffer.";

type Phase = "hidden" | "ask" | "adding" | "added" | "failed";

/** localStorage can throw (private modes, blocked storage) — never break the shell. */
function seen(userId: string): boolean {
  try {
    return localStorage.getItem(SEEN_PREFIX + userId) !== null;
  } catch {
    return true;
  }
}
function markSeen(userId: string): void {
  try {
    localStorage.setItem(SEEN_PREFIX + userId, "1");
  } catch {
    // Not remembered — the card may come back once; harmless.
  }
}

export function PasskeyOffer() {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>("hidden");
  const [userId, setUserId] = useState<string | null>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (!PASSKEYS_ENABLED) return;
    let live = true;
    void (async () => {
      const { data } = await passkeyClient().auth.getSession();
      const user = data.session?.user;
      if (!user || seen(user.id) || mustSetPassword(user)) return;
      const id = user.id;
      if (!(await deviceSupportsPasskeys())) return;
      const existing = await listPasskeys();
      if (!live || existing === null) return;
      // Already has a passkey (another device): don't ask, and don't re-check
      // on every load.
      if (existing.length > 0) {
        markSeen(id);
        return;
      }
      setUserId(id);
      setPhase("ask");
    })();
    return () => {
      live = false;
    };
  }, []);

  if (!PASSKEYS_ENABLED || phase === "hidden" || pathname === "/profile/account") return null;

  function remember() {
    if (userId) markSeen(userId);
  }
  async function onYes() {
    remember();
    setPhase("adding");
    const res = await addPasskey();
    setPhase(res.ok ? "added" : res.cancelled ? "hidden" : "failed");
  }
  function onLater() {
    remember();
    setPhase("hidden");
  }

  return (
    <div
      role="dialog"
      aria-labelledby="passkey-offer-title"
      className="absolute inset-x-md bottom-md z-20 flex flex-col gap-sm rounded-lg bg-card p-md shadow-lifted"
    >
      {phase === "added" || phase === "failed" ? (
        <>
          <p role="status" className="type-body text-ink">
            {phase === "added" ? t("passkeys.added") : t("passkeys.addFailed")}
          </p>
          <button
            type="button"
            onClick={() => setPhase("hidden")}
            className="min-h-11 w-full rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation"
          >
            {t("common.close")}
          </button>
        </>
      ) : (
        <>
          <h2 id="passkey-offer-title" className="type-heading text-ink">
            {t("passkeys.offerTitle")}
          </h2>
          <p className="type-label text-muted">{t("passkeys.offerHint")}</p>
          <div className="flex gap-sm">
            <button
              type="button"
              onClick={() => void onYes()}
              disabled={phase === "adding"}
              className="min-h-11 flex-1 rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation"
            >
              {phase === "adding" ? t("passkeys.adding") : t("passkeys.offerYes")}
            </button>
            <button
              type="button"
              onClick={onLater}
              disabled={phase === "adding"}
              className="min-h-11 flex-1 rounded-md bg-hairline px-md py-xs type-heading text-ink interactive touch-manipulation"
            >
              {t("passkeys.offerLater")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
