"use client";

/**
 * Home — the "הכל" (all) glance view: a vertical column of full-width preview
 * cards, one per INSTALLED app. Real tools render their own DashboardCard; stub
 * apps render a same-size placeholder card of dummy rows. Everything is read from
 * the registry (source of truth) filtered by the installed set — no hardcoded
 * lists. When nothing is installed yet, a friendly empty state points at "+".
 *
 * EDIT MODE (#76): a long-press on a window turns it on. The windows wiggle,
 * can be dragged to a new place, and each shows an eye to hide it from Home
 * (the tool stays in the space and in the top row). The window order is the
 * user's own per space, separate from the top row's order.
 */
import type { AppManifest } from "@platform/cortex-core";
import Link from "next/link";
import { appRoute, useRegisteredApps } from "@/cortex/apps";
import { useInstalledApps } from "@/lib/installed-apps";
import { TOOL_VIEWS } from "@/tools";
import { AppIcon, appColorClasses } from "@/components/app-visuals";
import { EmptyState } from "@/components/EmptyState";
import { EyeIcon, EyeOffIcon, GripIcon, PlusIcon } from "@/components/icons";
import { setEditMode, useEditMode, useShellLayout } from "@/lib/shell-layout";
import { applyOrder, toggleHidden } from "@/lib/shell-layout-core";
import { useLongPress } from "@/lib/use-long-press";
import { useSortable } from "@/lib/use-sortable";
import type { ReactNode } from "react";
import { useI18n, type MessageKey } from "@/i18n";

/**
 * A stub's preview card — same size and visual language as a real DashboardCard
 * (title + icon + a few rows), filled with dummy skeleton rows so it reads as
 * real content rather than an empty box.
 */
function PlaceholderPreviewCard({ manifest }: { manifest: AppManifest }) {
  const { t } = useI18n();

  return (
    <div className="rounded-lg bg-card p-md">
      <div className="mb-sm flex items-center gap-xs">
        <span
          className={`flex h-9 w-9 items-center justify-center rounded-full ${appColorClasses(manifest.color)}`}
        >
          <AppIcon icon={manifest.icon} width={20} height={20} />
        </span>
        <span className="type-heading text-ink">{t(manifest.name.key as MessageKey)}</span>
      </div>

      <ul className="flex flex-col divide-y divide-hairline">
        {Array.from({ length: 4 }).map((_, i) => (
          <li key={i} className="flex items-center justify-between py-sm">
            <span className="h-3 w-1/3 rounded-full bg-hairline" />
            <span className="h-3 w-8 rounded-full bg-hairline" />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HomeView({
  userId,
  orgId,
  isAdmin,
}: {
  userId: string;
  orgId: string;
  isAdmin: boolean;
}) {
  const { t } = useI18n();
  const apps = useRegisteredApps();
  const installed = useInstalledApps();
  const editing = useEditMode();
  const [layout, updateLayout] = useShellLayout({ userId, orgId });

  // Render in the user's INSTALL order (not registry order): walk the installed
  // list and resolve each id against the registry.
  const byId = new Map(apps.map((manifest) => [manifest.id, manifest]));
  const installedApps = installed.flatMap((id) => {
    const manifest = byId.get(id);
    if (!manifest) return [];
    // Hide an admin-only tool's card from non-admins, matching the catalog gate
    // that dims/locks the same tool.
    if (manifest.requiresAdmin && !isAdmin) return [];
    return [manifest];
  });

  // The user's own window order for this space; hidden windows only in edit mode.
  const cardIds = applyOrder(
    installedApps.map((m) => m.id),
    layout.cards,
  );
  const sortable = useSortable({
    ids: cardIds,
    axis: "y",
    enabled: editing,
    onCommit: (next) => updateLayout((prev) => ({ ...prev, cards: next })),
  });
  const manifestById = new Map(installedApps.map((m) => [m.id, m]));
  const hidden = new Set(layout.hidden);
  const shown = sortable.order.filter((id) => editing || !hidden.has(id));

  if (installedApps.length === 0) {
    return (
      <section aria-label={t("home.dashboardLabel")} className="flex flex-1 flex-col">
        <EmptyState
          icon={<PlusIcon />}
          // An employee: the manager connects them to tools (e.g. shifts, #51).
          title={isAdmin ? t("home.emptyInstalledTitle") : t("home.emptyMemberTitle")}
          hint={isAdmin ? t("home.emptyInstalledHint") : t("home.emptyMemberHint")}
        />
      </section>
    );
  }

  return (
    <section aria-label={t("home.dashboardLabel")} className="flex flex-1 flex-col gap-md">
      {shown.length === 0 ? (
        // Every window is hidden: say so, and offer the way back.
        <p className="flex flex-wrap items-center justify-center gap-xs py-lg type-label text-muted">
          {t("edit.allHidden")}
          <button
            type="button"
            onClick={() => setEditMode(true)}
            className="min-h-9 rounded-pill bg-card px-md type-label text-ink shadow-lifted touch-manipulation interactive"
          >
            {t("edit.arrange")}
          </button>
        </p>
      ) : null}
      {shown.map((id) => {
        const manifest = manifestById.get(id);
        if (!manifest) return null;
        const view = !manifest.stub ? TOOL_VIEWS[manifest.id] : undefined;
        const Card = view?.DashboardCard;
        const isHidden = hidden.has(id);
        const label = t(manifest.name.key as MessageKey);
        const dragged = sortable.dragging === id;
        return (
          // The drag handlers sit on this wrapper; the window itself is below.
          <div
            key={id}
            {...sortable.itemProps(id)}
            className={`relative rounded-lg ${editing && !dragged ? "ds-wiggle" : ""} ${
              dragged ? "z-10 scale-[1.02] shadow-lifted ring-2 ring-accent" : ""
            } ${isHidden ? "opacity-50" : ""}`}
          >
            <HomeWindow
              href={appRoute(manifest.id)}
              editing={editing}
              hiddenNow={isHidden}
              eyeLabel={`${t(isHidden ? "edit.showWindow" : "edit.hideWindow")}: ${label}`}
              onToggleHidden={() => updateLayout((prev) => toggleHidden(prev, id))}
              handle={
                // ⠿ — a finger here drags at once; elsewhere on the window it
                // scrolls (or drags after a short hold).
                <span
                  {...sortable.handleProps(id)}
                  role="img"
                  aria-label={t("edit.dragHandle")}
                  className="flex h-9 w-9 cursor-grab items-center justify-center rounded-full bg-card text-muted shadow-lifted"
                >
                  <GripIcon width={18} height={18} />
                </span>
              }
            >
              {Card ? <Card userId={userId} orgId={orgId} /> : <PlaceholderPreviewCard manifest={manifest} />}
            </HomeWindow>
          </div>
        );
      })}
    </section>
  );
}

/**
 * One window on Home. Outside edit mode: a link to the tool, and a long-press
 * turns edit mode on. In edit mode it does not navigate and shows a drag
 * handle and an eye that hides or shows it (the wiggle and the drag live on
 * the wrapper around it).
 */
function HomeWindow({
  href,
  editing,
  hiddenNow,
  eyeLabel,
  onToggleHidden,
  handle,
  children,
}: {
  href: string;
  editing: boolean;
  hiddenNow: boolean;
  eyeLabel: string;
  onToggleHidden: () => void;
  /** The drag handle, shown next to the eye in edit mode. */
  handle: ReactNode;
  children: ReactNode;
}) {
  const press = useLongPress<HTMLAnchorElement>(() => setEditMode(true), { enabled: !editing });
  return (
    <>
      <Link
        href={href}
        {...press.handlers}
        onClick={(e) => {
          if (press.guardClick(e)) return;
          if (editing) e.preventDefault();
        }}
        aria-disabled={editing || undefined}
        tabIndex={editing ? -1 : undefined}
        className="block select-none rounded-lg touch-manipulation interactive [-webkit-touch-callout:none]"
      >
        {children}
      </Link>
      {editing ? (
        // Positioned by a wrapper: `.interactive` would override `absolute`.
        <span className="absolute end-xs top-xs z-10 flex gap-xs">
          {handle}
          <button
            type="button"
            aria-pressed={hiddenNow}
            aria-label={eyeLabel}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onToggleHidden}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-card text-ink shadow-lifted touch-manipulation interactive"
          >
            {hiddenNow ? <EyeOffIcon width={18} height={18} /> : <EyeIcon width={18} height={18} />}
          </button>
        </span>
      ) : null}
    </>
  );
}
