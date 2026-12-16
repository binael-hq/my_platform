"use client";

/**
 * Installed-apps state — the single source of truth for WHICH apps the user has
 * added to their shell (their `app_instances`, in Cortex terms).
 *
 * BACKEND: `public.app_instances`, per-user-per-org, reached through the SERVER
 * ACTIONS in `@/lib/installed-apps.actions`. Identity is never passed from here —
 * each action derives it from `requireSession()` (the session cookie), so a
 * react-query background refetch is re-authenticated exactly like the first fetch.
 *
 * The read keeps its ORIGINAL SHAPE — `useInstalledApps(): string[]` in install
 * order — so screens (Home, AppShell, Header, catalog) did not change. Writes moved
 * to {@link useAppInstaller}, which applies an OPTIMISTIC cache update and then
 * reconciles against the server (invalidate on success, invalidate to revert on
 * failure). Mirrors the `useStaffMembers` pattern.
 *
 * PINNED apps are a SEPARATE, still-local concern: pin order is a device
 * preference, not org state, so it remains in localStorage behind the functions at
 * the bottom of this file. Untouched by the server swap.
 */
import { useCallback, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listInstalledApps,
  installApp,
  uninstallApp,
} from "@/lib/installed-apps.actions";

/** The single queryKey every installed-apps consumer shares. */
export const INSTALLED_APPS_KEY = ["installed-apps"] as const;

/** Prefix of the store's per-space installed state (#77). Every install /
 * uninstall invalidates it next to INSTALLED_APPS_KEY, so the store never
 * shows a stale "installed". */
export const STORE_KEY = ["store"] as const;

// ---- Installed apps (server-backed) -----------------------------------------

/**
 * Reactive view of the installed-app ids, in INSTALL order (earliest first).
 * Returns `[]` while loading or on error, so callers never branch on undefined —
 * the same `string[]` contract the localStorage version had.
 *
 * Empty on the server and first client paint (so hydration matches — the same
 * seam usePinnedApps keeps below), then the shared cache takes over. The gate is
 * LOAD-BEARING, not an artifact: the always-mounted shell (Header/AppShell)
 * starts this query the moment it hydrates, so by the time a later-streamed
 * segment (e.g. the catalog page behind loading.tsx) hydrates, the cache can
 * already hold the installed set — and an ungated read would render it on the
 * hydration pass, mismatching the server HTML (which always rendered `[]`).
 * React refuses to patch attribute mismatches (aria-pressed and friends), so
 * stripping this gate brings back a real, visible hydration bug.
 */
export function useInstalledApps(): string[] {
  const query = useQuery({
    queryKey: INSTALLED_APPS_KEY,
    queryFn: listInstalledApps,
  });
  const hydrated = useHydrated();
  return hydrated ? (query.data ?? []) : [];
}

/**
 * The two writes, both OPTIMISTIC: the shared cache flips immediately so the chips
 * row / catalog badge respond on tap, then the server action runs. On success we
 * invalidate to pick up the authoritative order; on failure we ALSO invalidate,
 * which refetches and thereby reverts the optimistic edit. A raw error string is
 * never surfaced — the list simply snaps back to the truth.
 */
export function useAppInstaller(): {
  install: (appKey: string) => void;
  uninstall: (appKey: string) => void;
} {
  const qc = useQueryClient();

  const install = useCallback(
    (appKey: string) => {
      qc.setQueryData<string[]>(INSTALLED_APPS_KEY, (prev) =>
        prev?.includes(appKey) ? prev : [...(prev ?? []), appKey],
      );
      void (async () => {
        try {
          await installApp(appKey);
        } finally {
          // Success: adopt the server's authoritative list. Failure: the refetch
          // IS the revert.
          void qc.invalidateQueries({ queryKey: INSTALLED_APPS_KEY });
          void qc.invalidateQueries({ queryKey: STORE_KEY });
        }
      })();
    },
    [qc],
  );

  const uninstall = useCallback(
    (appKey: string) => {
      qc.setQueryData<string[]>(INSTALLED_APPS_KEY, (prev) =>
        (prev ?? []).filter((k) => k !== appKey),
      );
      void (async () => {
        try {
          await uninstallApp(appKey);
        } finally {
          void qc.invalidateQueries({ queryKey: INSTALLED_APPS_KEY });
          void qc.invalidateQueries({ queryKey: STORE_KEY });
        }
      })();
    },
    [qc],
  );

  return { install, uninstall };
}

const noopSubscribe = () => () => {};

/**
 * False on the server and during the hydration render, true afterwards. Uses
 * useSyncExternalStore's server snapshot instead of a mount-time effect +
 * setState, so React Compiler doesn't flag a cascading render
 * (react-hooks/set-state-in-effect); the render sequence is the same.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

// ---- Pinned apps (device-local; NOT part of the server swap) ----------------

const PINNED_KEY = "cortex.pinnedApps";

type Listener = () => void;
const listeners = new Set<Listener>();

function readPinned(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PINNED_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    // A JSON string array whose ORDER is the pin order. Be defensive about
    // anything else (old/corrupt state): ignore non-arrays, keep only strings,
    // de-dupe preserving first-seen (pin) order — never throw.
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const value of parsed) {
      if (typeof value === "string" && !seen.has(value)) {
        seen.add(value);
        ids.push(value);
      }
    }
    return ids;
  } catch {
    return [];
  }
}

// Cached parse of localStorage for useSyncExternalStore, which needs the same
// array back until something actually changes. Cleared by writePinned().
let pinnedSnapshot: string[] | null = null;
const EMPTY_PINNED: string[] = [];

function getPinnedSnapshot(): string[] {
  if (pinnedSnapshot === null) pinnedSnapshot = readPinned();
  return pinnedSnapshot;
}

function writePinned(ids: string[]): void {
  pinnedSnapshot = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PINNED_KEY, JSON.stringify(ids));
    } catch {
      /* ignore quota/availability errors — state still lives in memory this session */
    }
  }
  for (const listener of listeners) listener();
}

/** Subscribe to pin changes. Returns an unsubscribe function. Internal: the only
 * consumer is {@link usePinnedApps}. */
function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The ids of pinned apps, in PIN order (first pinned first, newly pinned last).
 * Pinned apps sort to the front of the chips row. */
export function listPinned(): string[] {
  return readPinned();
}

/** Whether a given app id is pinned. */
export function isPinned(id: string): boolean {
  return readPinned().includes(id);
}

/** Toggle an app's pinned state: unpin if pinned, else pin (append to the end). */
export function togglePin(id: string): void {
  const ids = readPinned();
  if (ids.includes(id)) {
    writePinned(ids.filter((existing) => existing !== id));
  } else {
    writePinned([...ids, id]);
  }
}

/**
 * Reactive view of the pinned-app ids. Empty on the server and first client paint
 * (so hydration matches), then loads from localStorage and stays in sync with
 * togglePin() from anywhere. A pin for an app that is no longer installed is inert
 * — AppShell intersects this list with the installed one before rendering.
 */
export function usePinnedApps(): string[] {
  return useSyncExternalStore(subscribe, getPinnedSnapshot, () => EMPTY_PINNED);
}
