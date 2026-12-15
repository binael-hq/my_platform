"use client";

/**
 * Whether the signed-in user is a platform owner — read once per session view
 * and shared, for the shell's "ניהול מערכת" chip (ARCHITECTURE.md #54).
 * DECORATION ONLY; the /tools/admin page is the boundary.
 *
 * `false` on the server and the first client paint (the same hydration gate as
 * useInstalledApps — the shell is always mounted, and an ungated read would
 * render a chip the server HTML did not have), and `false` while loading or on
 * error.
 */
import { useQuery } from "@tanstack/react-query";
import { amIPlatformOwnerAction } from "@/lib/platform-owner.actions";
import { useHydrated } from "@/lib/installed-apps";

export const PLATFORM_OWNER_KEY = ["platform-owner"] as const;

export function usePlatformOwner(): boolean {
  const query = useQuery({
    queryKey: PLATFORM_OWNER_KEY,
    queryFn: amIPlatformOwnerAction,
  });
  const hydrated = useHydrated();
  return hydrated && query.data === true;
}
