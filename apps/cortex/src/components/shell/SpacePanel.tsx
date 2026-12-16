"use client";

/**
 * The small floating name panel (#74): one field and two word-buttons. Used to
 * create a space (from the fan's "+" and from the profile's "Open a business")
 * and to rename one (a long-press on a space in the fan). No backdrop, no
 * window: the caller places it, and Escape / "Cancel" closes it.
 */
import { useEffect, useRef, useState, useTransition, type CSSProperties } from "react";
import { useI18n, type MessageKey } from "@/i18n";
import { createOrgAction } from "@/app/(app)/profile/s/[key]/create-org.actions";
import { switchSpace } from "@/lib/spaces.actions";
import { ORG_COOKIE, setPreferenceCookie } from "@/lib/cookies";

export const PANEL_CLASS =
  "ds-panel flex w-64 max-w-[calc(100vw-2rem)] flex-col gap-xs rounded-lg border border-hairline bg-card p-sm shadow-lifted";
const FIELD_CLASS =
  "min-h-11 w-full rounded-md bg-screen px-sm py-xs type-body text-ink outline-none placeholder:text-muted interactive";
const WORD = "min-h-9 rounded-pill px-md py-2xs type-label touch-manipulation interactive";

export function NamePanel({
  title,
  initialName = "",
  submitLabel,
  pendingLabel,
  onSubmit,
  onCancel,
  style,
  className = "",
}: {
  title: string;
  initialName?: string;
  submitLabel: string;
  pendingLabel: string;
  /** Resolves to an error to show, or null when done. */
  onSubmit: (name: string) => Promise<MessageKey | null>;
  onCancel: () => void;
  style?: CSSProperties;
  className?: string;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const canSubmit = name.trim().length > 0 && !pending;

  return (
    <form
      role="dialog"
      aria-label={title}
      data-space-panel=""
      style={style}
      className={`${PANEL_CLASS} ${className}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSubmit) return;
        setError(null);
        startTransition(async () => {
          const err = await onSubmit(name);
          if (err) setError(err);
        });
      }}
    >
      <input
        ref={inputRef}
        type="text"
        name="organizationName"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={t("spaces.namePlaceholder")}
        aria-label={title}
        maxLength={200}
        className={FIELD_CLASS}
      />
      {error ? (
        <p role="status" className="type-caption text-danger">
          {t(error)}
        </p>
      ) : null}
      <div className="flex justify-end gap-2xs">
        <button type="button" onClick={onCancel} className={`${WORD} text-muted`}>
          {t("spaces.cancel")}
        </button>
        <button type="submit" disabled={!canSubmit} className={`${WORD} bg-accent text-on-fill disabled:opacity-50`}>
          {pending ? pendingLabel : submitLabel}
        </button>
      </div>
    </form>
  );
}

/**
 * Create a business through the EXISTING path (createOrgAction, #30: the
 * caller becomes its admin), make it the active space through the
 * server-checked switch, and load "/" in it — a full load, as every space
 * switch does.
 */
export async function createSpaceAndEnter(name: string): Promise<MessageKey | null> {
  const fd = new FormData();
  fd.set("organizationName", name);
  // Never throws: a failed request (offline, server error) becomes one
  // translated line in the panel, not the error screen.
  let createdOrgId: string | null;
  try {
    const res = await createOrgAction({ error: null, createdOrgId: null }, fd);
    if (res.error) return res.error;
    createdOrgId = res.createdOrgId;
  } catch {
    return "spaces.errorFailed";
  }
  if (!createdOrgId) return "spaces.errorFailed";
  // The business now exists. If the checked switch fails, still enter it the
  // way the Organizations screen always has (client cookie + full load):
  // requireSession() re-checks the cookie against the memberships anyway (#70).
  const sw = await switchSpace(createdOrgId).catch(() => ({ ok: false as const }));
  if (!sw.ok) setPreferenceCookie(ORG_COOKIE, createdOrgId);
  window.location.assign("/");
  return null;
}

export function CreateSpacePanel(props: {
  onCancel: () => void;
  style?: CSSProperties;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <NamePanel
      title={t("spaces.newSpace")}
      submitLabel={t("spaces.create")}
      pendingLabel={t("spaces.creating")}
      onSubmit={createSpaceAndEnter}
      {...props}
    />
  );
}
