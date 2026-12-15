"use client";

/**
 * "Fingerprint sign-in" in My account (#50): the user's passkeys (devices), each
 * with a delete, plus "add this device". Renders NOTHING unless
 * NEXT_PUBLIC_PASSKEYS_ENABLED=true. "Add this device" shows only where the
 * device has a built-in authenticator; the list and delete work everywhere (a
 * user can remove a lost phone's passkey from a laptop).
 *
 * Supabase scopes every call to the signed-in user's own passkeys; there is no
 * way to list or delete someone else's from here.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/i18n";
import { ListSection } from "@/components/profile/SettingsList";
import { InfoIcon } from "@/components/icons";
import {
  PASSKEYS_ENABLED,
  addPasskey,
  deletePasskey,
  deviceSupportsPasskeys,
  listPasskeys,
  type PasskeyItem,
} from "@/lib/passkeys";

export function PasskeysSection() {
  const { t, locale } = useI18n();
  const [items, setItems] = useState<PasskeyItem[] | null | "error">(null);
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const formatDate = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale === "he" ? "he-IL" : "en-GB", {
      dateStyle: "short",
      timeZone: "Asia/Jerusalem",
    });
    return (iso: string) => fmt.format(new Date(iso));
  }, [locale]);

  const reload = useCallback(async () => {
    const list = await listPasskeys();
    setItems(list ?? "error");
  }, []);

  useEffect(() => {
    if (!PASSKEYS_ENABLED) return;
    let live = true;
    void listPasskeys().then((list) => {
      if (live) setItems(list ?? "error");
    });
    void deviceSupportsPasskeys().then((ok) => {
      if (live) setSupported(ok);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!PASSKEYS_ENABLED) return null;

  async function onAdd() {
    setMessage(null);
    setBusy("add");
    const res = await addPasskey();
    setBusy(null);
    if (res.ok) await reload();
    else if (!res.cancelled) setMessage(t("passkeys.addFailed"));
  }
  async function onRemove(id: string) {
    if (!window.confirm(t("passkeys.removeConfirm"))) return;
    setMessage(null);
    setBusy(id);
    const ok = await deletePasskey(id);
    setBusy(null);
    if (ok) await reload();
    else setMessage(t("passkeys.removeFailed"));
  }

  return (
    <ListSection title={t("passkeys.section")}>
      <div className="flex flex-col gap-sm px-md py-sm">
        <p className="type-caption text-muted">{t("passkeys.sectionHint")}</p>

        {items === "error" ? (
          <p className="type-label text-muted">{t("passkeys.loadFailed")}</p>
        ) : items && items.length === 0 ? (
          <p className="type-label text-muted">{t("passkeys.none")}</p>
        ) : items ? (
          <ul className="flex flex-col gap-xs">
            {items.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-sm rounded-md bg-screen px-sm py-xs">
                <div className="flex min-w-0 flex-col">
                  <span className="type-body text-ink">{p.friendly_name || t("passkeys.unnamed")}</span>
                  <span className="type-caption text-muted">
                    {t("passkeys.addedOn").replace("{date}", formatDate(p.created_at))}
                    {p.last_used_at ? ` · ${t("passkeys.lastUsed").replace("{date}", formatDate(p.last_used_at))}` : ""}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void onRemove(p.id)}
                  disabled={busy !== null}
                  className="min-h-11 shrink-0 rounded-md px-sm type-label text-danger interactive touch-manipulation"
                >
                  {t("passkeys.remove")}
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {message ? (
          <p role="alert" className="flex items-start gap-xs rounded-md bg-danger/10 px-sm py-xs type-label text-danger">
            <InfoIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
            <span>{message}</span>
          </p>
        ) : null}

        {supported ? (
          <button
            type="button"
            onClick={() => void onAdd()}
            disabled={busy !== null}
            className="min-h-11 w-full rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]"
          >
            {busy === "add" ? t("passkeys.adding") : t("passkeys.addThisDevice")}
          </button>
        ) : null}
      </div>
    </ListSection>
  );
}
