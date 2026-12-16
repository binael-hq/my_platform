"use client";

/**
 * The bottom tab bar — 5 slots with the AI button as the central hero.
 *
 * RTL order (right → left, matching the Standard):
 *   1. Home (right-most)   2. Catalog   3. AI hero (center)
 *   4. Comms               5. Profile (left-most)
 *
 * The four corner slots are route links (active state via the current path)
 * showing a visible caption label alongside the icon; the Link's `aria-label`
 * matches the visible text. The center AI hero is a button that TOGGLES the AI
 * sheet (it is not a route) — tapping it while the sheet is open closes it,
 * like the profile tab.
 *
 * The bar sits at `z-50`, above every overlay (AI sheet, urgency inbox), so it is
 * always visible and tappable — the sheet opens above it, never over it.
 *
 * A LONG-PRESS on Home (or right-click / the context-menu key) opens the spaces
 * fan (#74) around it; a normal tap on Home works exactly as before.
 */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useState, type HTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { HomeIcon, GridIcon, ChatIcon, UserIcon, SparkIcon } from "@/components/icons";
import { useI18n } from "@/i18n";
import { canGoBackInApp } from "@/lib/navigation-history";
import { useLongPress } from "@/lib/use-long-press";
import { SpaceFan, type FanAnchor } from "./SpaceFan";

function TabLink({
  href,
  label,
  icon,
  active,
  onClick,
  extra,
}: {
  href: string;
  label: string;
  icon: ReactNode;
  active: boolean;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
  /** Extra props for the link (Home's long-press handlers). */
  extra?: HTMLAttributes<HTMLAnchorElement>;
}) {
  return (
    <Link
      href={href}
      prefetch={true}
      {...extra}
      onClick={onClick}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-11 flex-1 flex-col items-center justify-center gap-2xs touch-manipulation interactive motion-safe:active:scale-[0.97] select-none [-webkit-touch-callout:none] ${
        active ? "text-accent" : "text-muted"
      }`}
    >
      <span>{icon}</span>
      <span className="type-caption">{label}</span>
    </Link>
  );
}

export function TabBar({
  aiOpen,
  onToggleAi,
  onHomeReselect,
}: {
  aiOpen: boolean;
  onToggleAi: () => void;
  onHomeReselect: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useI18n();
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  // Re-tapping the home tab while already on home scrolls to the top instead of a
  // no-op re-navigation. Off home → the Link navigates to "/" as normal.
  const onHomeScreen = pathname === "/";
  const reselectHome = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    onHomeReselect();
  };

  // The spaces fan (#74), anchored at Home's icon. It closes on any route
  // change, like the other overlays.
  const [fan, setFan] = useState<FanAnchor | null>(null);
  const [fanByKeyboard, setFanByKeyboard] = useState(false);
  const [fanPath, setFanPath] = useState(pathname);
  if (pathname !== fanPath) {
    setFanPath(pathname);
    setFan(null);
  }
  const closeFan = useCallback(() => setFan(null), []);
  const homePress = useLongPress<HTMLAnchorElement>((el) => {
    const icon = el.querySelector("span") ?? el;
    const r = icon.getBoundingClientRect();
    setFanByKeyboard(false);
    setFan({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  });
  const onHomeClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (homePress.guardClick(e)) return;
    if (onHomeScreen) reselectHome(e);
  };

  // Toggle the profile tab: when already ON the profile screen, tapping it closes
  // it exactly like the top-bar back chevron instead of a no-op re-navigation.
  // Scoped to the exact route — on sub-pages the tap still routes up to /profile
  // as normal. GUARDED: router.back() only when there is in-app history to return
  // to (see lib/navigation-history); on a deep link / cold start it falls back to
  // router.push("/") so back can never eject the user from the app.
  const onProfileScreen = pathname === "/profile";
  const toggleProfile = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (canGoBackInApp()) {
      router.back();
    } else {
      router.push("/");
    }
  };

  return (
    <nav
      aria-label={t("common.mainNav")}
      // `shrink-0`: never let the flex column compress the bar — it must keep its
      // full height at every scroll position. The bottom padding keeps clear of
      // the system nav bar (env safe-area) on top of the shell tracking the real
      // visible viewport height (see AppShell), which handles Chrome's URL bar.
      className="relative z-50 mt-auto flex shrink-0 items-end justify-between gap-2xs rounded-t-xl border-t border-hairline bg-card px-sm pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2xs"
    >
      <TabLink
        href="/"
        label={t("tabs.home")}
        icon={<HomeIcon />}
        active={isActive("/")}
        onClick={onHomeClick}
        extra={{
          ...homePress.handlers,
          "aria-haspopup": "menu",
          "aria-expanded": fan !== null,
          onKeyDown: (e) => {
            if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
              e.preventDefault();
              const r = (e.currentTarget.querySelector("span") ?? e.currentTarget).getBoundingClientRect();
              setFanByKeyboard(true);
              setFan({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
            }
          },
        }}
      />
      {fan ? <SpaceFan anchor={fan} onClose={closeFan} focusFirst={fanByKeyboard} /> : null}
      {/* "All tools" opens the store (#79), the one place to add a tool: the
          same page as "+" at the end of the tool row. The old catalog page
          (/catalog) is no longer linked; it stays until it is removed. */}
      <TabLink
        href="/store"
        label={t("tabs.catalog")}
        icon={<GridIcon />}
        active={isActive("/store")}
      />

      {/* AI hero — larger, elevated above the bar. */}
      <div className="flex flex-1 justify-center">
        <button
          type="button"
          aria-label={t("tabs.ai")}
          aria-pressed={aiOpen}
          onClick={onToggleAi}
          className={`-mt-5 flex h-12 w-12 flex-col items-center justify-center rounded-full shadow-hero touch-manipulation interactive motion-safe:active:scale-[0.97] ${
            aiOpen ? "bg-inverse text-inverse-ink" : "bg-accent text-on-fill"
          }`}
        >
          <SparkIcon width={24} height={24} />
        </button>
      </div>

      <TabLink
        href="/comms"
        label={t("tabs.comms")}
        icon={<ChatIcon />}
        active={isActive("/comms")}
      />
      <TabLink
        href="/profile"
        label={t("tabs.profile")}
        icon={<UserIcon />}
        active={isActive("/profile")}
        onClick={onProfileScreen ? toggleProfile : undefined}
      />
    </nav>
  );
}
