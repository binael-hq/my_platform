"use client";

/**
 * The store (ARCHITECTURE.md #77) — opened by "+" at the end of the tool row,
 * like a tool: the row stays and "+" is marked. "כל הכלים" in the bottom bar
 * opens it too (#79); the old catalog page is no longer linked.
 *
 * - Header: back, "חנות", and "מוסיף אל: <space> ▾". The store adds to that
 *   space; it always starts as "כללי" (the personal space — a new tool
 *   starts there), and ▾ picks another of the user's spaces WITHOUT
 *   switching to it.
 * - A plain list grouped by category: icon, name, one explaining line, and
 *   "הוסף" / "מותקן ✓" + "פתח". "פתח" opens a tool installed in the chosen
 *   space, after `switchSpace` (#74's server-checked switch); into another
 *   space with a full load of the tool's page, so the tool opens inside that
 *   space (#80). An admin-only tool, where the user is
 *   not an admin, is
 *   marked for admins; a tool that is not out yet is marked "בקרוב".
 * - At the end: "לא מוצא מה שצריך? דברו איתנו" — marked "בקרוב": there is no
 *   request mechanism yet.
 * - The floating bar: ☰ (pick a category) | הכל | מותקנים (what is installed in
 *   the chosen space, each removable) | search.
 *
 * Adding / removing is #75's server-checked `setToolInSpace` (the same rules
 * as the long-press panel). Removing deletes only the install, never data.
 */
import type { AppManifest, ToolCategory } from "@platform/cortex-core";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { appRoute, useRegisteredApps } from "@/cortex/apps";
import { AppIcon, appColorClasses } from "@/components/app-visuals";
import { BackButton } from "@/components/profile/BackButton";
import { CheckIcon, LockIcon } from "@/components/icons";
import {
  BarDivider,
  BarMenu,
  BarSearch,
  BarSegments,
  FloatingBar,
} from "@/components/floating-bar/FloatingBar";
import { toolSpacesKey } from "@/components/shell/ToolSpacesPanel";
import { dictionaries, useI18n, type MessageKey } from "@/i18n";
import { INSTALLED_APPS_KEY, STORE_KEY } from "@/lib/installed-apps";
import { switchSpace } from "@/lib/spaces.actions";
import { getStoreState, type StoreSpace } from "@/lib/store.actions";
import { setToolInSpace } from "@/lib/tool-spaces.actions";

const CATEGORIES: ToolCategory[] = ["personal", "productivity", "people", "operations", "finance"];
type Filter = "all" | "installed";

const storeKey = (target: string | null) => [...STORE_KEY, target ?? "default"] as const;

const hasLine = (id: string) => id in dictionaries.he.storeLines;

const PILL =
  "flex min-h-9 shrink-0 items-center gap-2xs rounded-pill px-md type-label touch-manipulation interactive motion-safe:active:scale-[0.97]";

export function StoreView() {
  const { t } = useI18n();
  const apps = useRegisteredApps();
  const qc = useQueryClient();
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [category, setCategory] = useState<ToolCategory | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // "Added to <space>" after adding into a space the user is not in: the
  // tool row then does not change, so say where it went.
  const [addedTo, setAddedTo] = useState<string | null>(null);

  const q = useQuery({
    queryKey: storeKey(target),
    queryFn: () => getStoreState(target),
    retry: 1,
    staleTime: 0,
    // Switching the target keeps the list on screen until the new one arrives
    // (dimmed, and its buttons off, so nothing lands in the old space).
    placeholderData: (prev) => prev,
  });
  const state = q.data;
  const switching = q.isPlaceholderData;
  const space = switching ? null : (state?.spaces.find((s) => s.id === state.targetId) ?? null);
  const installed = new Set(state?.installed ?? []);
  // The last spaces we saw, so the picker still works if a target fails to
  // load (the user can pick another space instead of being stuck).
  const [seenSpaces, setSeenSpaces] = useState<StoreSpace[]>([]);
  if (state && state.spaces !== seenSpaces) setSeenSpaces(state.spaces);
  const pickerSpaces = state?.spaces ?? seenSpaces;
  const pickerCurrent =
    pickerSpaces.find((s) => s.id === (target ?? state?.targetId)) ??
    pickerSpaces.find((s) => s.personal) ??
    pickerSpaces.find((s) => s.active) ??
    null;

  const spaceName = (s: StoreSpace) => (s.personal ? t("spaces.general") : s.name);
  const label = (m: AppManifest) => t(m.name.key as MessageKey);
  const line = (m: AppManifest) => (hasLine(m.id) ? t(`storeLines.${m.id}` as MessageKey) : "");

  const needle = search.trim().toLowerCase();
  const visible = apps.filter((m) => {
    if (filter === "installed" && !installed.has(m.id)) return false;
    if (category && m.category !== category) return false;
    if (!needle) return true;
    return `${label(m)} ${line(m)}`.toLowerCase().includes(needle);
  });

  async function toggle(m: AppManifest, on: boolean) {
    if (!space || busy) return;
    setBusy(m.id);
    setFailed(false);
    setAddedTo(null);
    const res = await setToolInSpace(m.id, space.id, on).catch(() => ({ ok: false as const }));
    if (!res.ok) setFailed(true);
    else if (on && !space.active) setAddedTo(`${label(m)} · ${spaceName(space)}`);
    await qc.invalidateQueries({ queryKey: ["store"] });
    void qc.invalidateQueries({ queryKey: INSTALLED_APPS_KEY });
    void qc.invalidateQueries({ queryKey: toolSpacesKey(m.id) });
    setBusy(null);
  }

  // "פתח": always set the chosen space first (the server re-checks it is one
  // of the caller's spaces; it also covers a switch made in another tab since
  // the store loaded). Already the active space: a client navigation. Another
  // space: a full load, like the spaces fan, so the whole app reads it.
  async function openTool(m: AppManifest) {
    if (!space || busy) return;
    const to = appRoute(m.id);
    setBusy(m.id);
    setFailed(false);
    setAddedTo(null);
    const res = await switchSpace(space.id).catch(() => ({ ok: false as const }));
    if (res.ok) {
      if (space.active) router.push(to);
      else window.location.assign(to);
      return;
    }
    setFailed(true);
    setBusy(null);
  }

  function openButton(m: AppManifest) {
    return (
      <button
        type="button"
        disabled={busy !== null || !space}
        aria-label={`${t("store.open")}: ${label(m)}`}
        onClick={() => void openTool(m)}
        className={`${PILL} bg-accent text-on-fill disabled:opacity-50`}
      >
        {busy === m.id ? "…" : t("store.open")}
      </button>
    );
  }

  function action(m: AppManifest) {
    const name = label(m);
    if (m.status === "unavailable") {
      // Same word as the catalog. (setToolInSpace refuses it too, so an old
      // install of a since-withdrawn tool can't be removed here either.)
      return <span className="shrink-0 type-caption text-muted">{t("apps.unavailable")}</span>;
    }
    if (installed.has(m.id)) {
      // An admin-only tool where the caller is not an admin (left over from
      // before a demotion): its page would send them straight back here.
      const canOpen = !(m.requiresAdmin && !space?.isAdmin);
      if (filter === "installed") {
        return (
          <span className="flex shrink-0 items-center gap-xs">
            {canOpen ? openButton(m) : null}
            <button
              type="button"
              disabled={busy !== null || !space}
              aria-label={`${t("store.remove")}: ${name}`}
              onClick={() => void toggle(m, false)}
              className={`${PILL} bg-hairline text-ink disabled:opacity-50`}
            >
              {t("store.remove")}
            </button>
          </span>
        );
      }
      return (
        <span className="flex shrink-0 items-center gap-xs">
          <span className="flex items-center gap-2xs type-label text-success">
            {t("store.installed")}
            <CheckIcon width={14} height={14} aria-hidden />
          </span>
          {canOpen ? openButton(m) : null}
        </span>
      );
    }
    if (m.requiresAdmin && !space?.isAdmin) {
      return (
        <span className="flex shrink-0 items-center gap-2xs type-caption text-muted">
          <LockIcon width={12} height={12} aria-hidden />
          {t("store.adminOnly")}
        </span>
      );
    }
    return (
      <button
        type="button"
        disabled={busy !== null || !space}
        aria-label={`${t("store.add")}: ${name}`}
        onClick={() => void toggle(m, true)}
        className={`${PILL} bg-accent text-on-fill disabled:opacity-50`}
      >
        {busy === m.id ? "…" : t("store.add")}
      </button>
    );
  }

  function row(m: AppManifest) {
    const text = line(m);
    return (
      <li key={m.id} className={`flex items-center gap-sm py-sm ${m.status === "unavailable" ? "opacity-60" : ""}`}>
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${appColorClasses(m.color)}`}
        >
          <AppIcon icon={m.icon} width={20} height={20} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate type-heading text-ink">{label(m)}</span>
          {text ? <span className="type-caption text-muted">{text}</span> : null}
        </span>
        {action(m)}
      </li>
    );
  }

  const groups = (
    filter === "installed"
      ? [{ key: "installed", title: null as string | null, items: visible }]
      : CATEGORIES.map((c) => ({
          key: c,
          title: t(`categories.${c}` as MessageKey) as string | null,
          items: visible.filter((m) => m.category === c),
        }))
  ).filter((g) => g.items.length > 0);

  return (
    <div className="flex flex-1 flex-col">
      {/* Header: back on the physical left in both languages (see BackButton). */}
      <div dir="ltr" className="flex items-center gap-xs">
        <BackButton />
        <h1 className="flex-1 text-center type-title text-ink">{t("store.title")}</h1>
        <span className="h-10 w-10 shrink-0" aria-hidden />
      </div>
      <div className="flex justify-center pb-sm">
        <SpacePicker
          spaces={pickerSpaces}
          current={pickerCurrent}
          name={spaceName}
          onPick={(id) => {
            setFailed(false);
            setAddedTo(null);
            setTarget(id);
          }}
        />
      </div>

      {category ? (
        <div className="flex justify-center pb-xs">
          <button
            type="button"
            onClick={() => setCategory(null)}
            aria-label={t("store.clearCategory")}
            className={`${PILL} bg-hairline text-ink`}
          >
            {t(`categories.${category}` as MessageKey)} ✕
          </button>
        </div>
      ) : null}

      {q.isError ? (
        <p role="alert" className="flex items-center justify-center gap-xs py-lg type-label text-danger">
          {t("store.loadFailed")}
          <button type="button" onClick={() => void q.refetch()} className={`${PILL} bg-hairline text-ink`}>
            {t("store.retry")}
          </button>
        </p>
      ) : !state ? (
        <p className="py-lg text-center type-label text-muted">{t("store.loading")}</p>
      ) : (
        <div aria-busy={switching || undefined} className={switching ? "opacity-60" : undefined}>
          {failed ? (
            <p role="alert" className="pb-xs text-center type-caption text-danger">
              {t("store.actionFailed")}
            </p>
          ) : null}
          {addedTo ? (
            <p role="status" className="pb-xs text-center type-caption text-success">
              {t("store.addedTo")} {addedTo}
            </p>
          ) : null}
          {groups.length === 0 ? (
            <p className="py-lg text-center type-label text-muted">
              {filter === "installed" && !needle && !category ? t("store.noneInstalled") : t("store.noResults")}
            </p>
          ) : (
            groups.map((g) => (
              <section key={g.key} aria-label={g.title ?? t("store.filterInstalled")} className="pb-sm">
                {g.title ? <h2 className="pt-sm type-caption text-muted">{g.title}</h2> : null}
                <ul className="flex flex-col divide-y divide-hairline">{g.items.map(row)}</ul>
              </section>
            ))
          )}
          <p className="flex flex-wrap items-center justify-center gap-xs py-lg type-label text-muted">
            {t("store.talkToUs")}
            <span className="rounded-pill bg-hairline px-sm py-2xs type-caption text-muted">{t("store.soon")}</span>
          </p>
        </div>
      )}

      <FloatingBar label={t("store.barLabel")}>
        <BarMenu
          label={t("store.menu")}
          accent="violet"
          items={[
            { key: "all", label: t("store.allCategories"), onSelect: () => setCategory(null) },
            ...CATEGORIES.map((c) => ({
              key: c,
              label: t(`categories.${c}` as MessageKey),
              onSelect: () => setCategory(c),
            })),
          ]}
        />
        <BarDivider />
        <BarSegments<Filter>
          segments={[
            { key: "all", label: t("store.filterAll") },
            { key: "installed", label: t("store.filterInstalled") },
          ]}
          active={filter}
          onChange={(next) => {
            setFailed(false);
            setAddedTo(null);
            setFilter(next);
          }}
          accent="violet"
        />
        <BarDivider />
        <BarSearch
          value={search}
          onChange={setSearch}
          label={t("store.search")}
          placeholder={t("store.searchPlaceholder")}
          closeLabel={t("store.closeSearch")}
        />
      </FloatingBar>
    </div>
  );
}

/** "מוסיף אל: <space> ▾" and a small floating list of the user's spaces.
 * Picking one changes where the store adds; it does not switch spaces. */
function SpacePicker({
  spaces,
  current,
  name,
  onPick,
}: {
  spaces: StoreSpace[];
  current: StoreSpace | null;
  name: (s: StoreSpace) => string;
  onPick: (id: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    boxRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    // Tabbing out of it closes it.
    const onFocus = (e: FocusEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocus);
    };
  }, [open]);

  return (
    <div ref={boxRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={spaces.length === 0}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-9 items-center gap-2xs rounded-pill px-sm type-label text-muted touch-manipulation interactive"
      >
        {t("store.addingTo")}
        <span className="max-w-[12rem] truncate text-ink">{current ? name(current) : "…"}</span>
        <span aria-hidden>▾</span>
      </button>
      {open ? (
        // Positioned by this wrapper: `.interactive` would override `absolute`.
        <div className="absolute left-1/2 top-full z-30 mt-2xs -translate-x-1/2">
          <div
            role="dialog"
            aria-label={t("store.chooseSpace")}
            className="ds-panel flex w-56 max-w-[calc(100vw-2rem)] flex-col gap-2xs rounded-lg border border-hairline bg-card p-xs shadow-lifted"
          >
            {spaces.map((s) => {
              const on = s.id === current?.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    onPick(s.id);
                    setOpen(false);
                    buttonRef.current?.focus();
                  }}
                  className={`flex min-h-9 items-center justify-between gap-xs rounded-md px-sm text-start type-label touch-manipulation interactive ${
                    on ? "bg-accent text-on-fill" : "text-ink"
                  }`}
                >
                  <span className="truncate">{name(s)}</span>
                  {on ? <CheckIcon width={14} height={14} aria-hidden /> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
