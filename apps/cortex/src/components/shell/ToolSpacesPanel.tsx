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
import { useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LockIcon, PinIcon } from "@/components/icons";
import { useI18n } from "@/i18n";
import { INSTALLED_APPS_KEY, isPinned, togglePin } from "@/lib/installed-apps";
import { listToolSpaces, setToolInSpace, type ToolSpace } from "@/lib/tool-spaces.actions";
import { listMySpaces } from "@/lib/spaces.actions";
import { MY_SPACES_KEY } from "./SpaceFan";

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
  const mine = useQuery({ queryKey: MY_SPACES_KEY, queryFn: listMySpaces, staleTime: 30_000 });
  const activeOrgId = mine.data?.activeOrgId;
  const [failed, setFailed] = useState(false);
  const [pinned, setPinned] = useState(() => isPinned(appKey));

  const toggle = async (space: ToolSpace) => {
    if (space.locked) return;
    const on = !space.installed;
    setFailed(false);
    qc.setQueryData<ToolSpace[]>(key, (prev) =>
      (prev ?? []).map((s) => (s.id === space.id ? { ...s, installed: on } : s)),
    );
    const res = await setToolInSpace(appKey, space.id, on).catch(() => ({ ok: false as const }));
    void qc.invalidateQueries({ queryKey: key });
    if (!res.ok) {
      setFailed(true);
      return;
    }
    if (space.id === activeOrgId) {
      void qc.invalidateQueries({ queryKey: INSTALLED_APPS_KEY });
      if (!on && pathname === route) {
        onDone();
        router.push("/");
      }
    }
  };

  const title = t("toolSpaces.appearsIn").replace("{tool}", label);

  return (
    <div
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
