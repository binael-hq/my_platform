"use client";

/**
 * "<tool> appears in:" — the small floating panel a long-press on a tool word
 * opens (ARCHITECTURE.md #75). One word-button per space of the user; a lit
 * word means the tool is installed there. Tapping toggles it through the
 * server-checked `setToolInSpace`: on = install, off = remove from that space
 * (the tool's data is kept). A space where only an admin may change it is shown
 * locked. Pin / unpin (the old long-press menu) stays as a small word at the end.
 *
 * Optimistic: the word flips at once and snaps back if the server refuses.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LockIcon, PinIcon } from "@/components/icons";
import { useI18n } from "@/i18n";
import { INSTALLED_APPS_KEY, STORE_KEY, isPinned, togglePin } from "@/lib/installed-apps";
import { listToolSpaces, setToolInSpace, type ToolSpace } from "@/lib/tool-spaces.actions";

const WORD =
  "inline-flex min-h-9 items-center gap-2xs whitespace-nowrap rounded-pill border px-md type-label touch-manipulation interactive motion-safe:active:scale-[0.97]";

export const toolSpacesKey = (appKey: string) => ["tool-spaces", appKey] as const;

export function ToolSpacesPanel({
  appKey,
  label,
  route,
  onDone,
}: {
  appKey: string;
  label: string;
  /** The tool's page: removing it from the active space while on it goes home. */
  route: string;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const key = toolSpacesKey(appKey);
  const spacesQ = useQuery({ queryKey: key, queryFn: () => listToolSpaces(appKey) });
  const [failed, setFailed] = useState(false);
  // One toggle at a time: a quick second tap would send the opposite change
  // computed from a stale state.
  const [busy, setBusy] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Focus the first word once the list is there, so a keyboard user (Delete
  // / context-menu key on a word) lands inside the panel.
  const hasData = Boolean(spacesQ.data);
  useEffect(() => {
    if (hasData) rootRef.current?.querySelector<HTMLElement>("button")?.focus();
  }, [hasData]);
  const [pinned, setPinned] = useState(() => isPinned(appKey));

  const toggle = async (space: ToolSpace) => {
    if (space.locked || busy) return;
    const on = !space.installed;
    setFailed(false);
    setBusy(space.id);
    qc.setQueryData<ToolSpace[]>(key, (prev) =>
      (prev ?? []).map((s) => (s.id === space.id ? { ...s, installed: on } : s)),
    );
    const res = await setToolInSpace(appKey, space.id, on).catch(() => ({ ok: false as const }));
    await qc.invalidateQueries({ queryKey: key });
    setBusy(null);
    if (!res.ok) {
      setFailed(true);
      return;
    }
    // The top row shows the active space's tools: always refresh it (cheap).
    void qc.invalidateQueries({ queryKey: INSTALLED_APPS_KEY });
    void qc.invalidateQueries({ queryKey: STORE_KEY });
    if (space.active && !on && (pathname === route || pathname.startsWith(`${route}/`))) {
      onDone();
      router.push("/");
    }
  };

  const title = t("toolSpaces.appearsIn").replace("{tool}", label);

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={title}
      className="ds-panel flex w-64 max-w-[calc(100vw-2rem)] flex-col gap-xs rounded-lg border border-hairline bg-card p-sm shadow-lifted"
    >
      <p className="type-caption text-muted">{title}</p>
      {spacesQ.data ? (
        <div className="flex flex-wrap gap-2xs">
          {spacesQ.data.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={s.installed}
              aria-disabled={s.locked || undefined}
              aria-busy={busy === s.id || undefined}
              title={s.locked ? t("toolSpaces.lockedHint") : undefined}
              onClick={() => void toggle(s)}
              className={`${WORD} ${
                s.locked
                  ? "cursor-not-allowed border-hairline text-muted opacity-60"
                  : s.installed
                    ? "border-accent bg-accent text-on-fill"
                    : "border-hairline text-ink"
              }`}
            >
              {s.locked ? <LockIcon width={14} height={14} aria-hidden /> : null}
              <span className="max-w-[8rem] truncate">{s.personal ? t("spaces.general") : s.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="type-caption text-muted">{t("toolSpaces.loading")}</p>
      )}
      {spacesQ.data?.some((s) => s.locked) ? (
        <p className="type-caption text-muted">{t("toolSpaces.lockedHint")}</p>
      ) : null}
      {failed ? (
        <p role="status" className="type-caption text-danger">
          {t("toolSpaces.failed")}
        </p>
      ) : null}
      <div className="flex justify-end border-t border-hairline pt-xs">
        <button
          type="button"
          aria-pressed={pinned}
          onClick={() => {
            togglePin(appKey);
            setPinned(isPinned(appKey));
          }}
          className={`${WORD} border-transparent text-muted`}
        >
          <PinIcon width={14} height={14} aria-hidden />
          {t(pinned ? "apps.unpin" : "apps.pin")}
        </button>
      </div>
    </div>
  );
}
