"use client";

/**
 * The user's arrangement of the ACTIVE space (ARCHITECTURE.md #76), kept on
 * the device in localStorage — the same mechanism as pinning, so there is no
 * table and no migration. Keyed by user AND space (lib/shell-layout-core.ts),
 * so two people on one phone, or one person's two spaces, never share it.
 * The cost: it does not follow the user to another device (recorded as
 * open work in docs/shell-spaces-plan.md).
 *
 * Also the shell's EDIT MODE flag (wiggle + drag + hide), shared by the top
 * row, Home and the small "drag to arrange · Done" bar.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { listMySpaces } from "@/lib/spaces.actions";
import { EMPTY_LAYOUT, layoutKey, parseLayout, type ShellLayout } from "./shell-layout-core";

export const MY_SPACES_KEY = ["my-spaces"] as const;

type Listener = () => void;
const listeners = new Set<Listener>();
const subscribe = (l: Listener) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const emit = () => {
  for (const l of listeners) l();
};

// ---- the arrangement ---------------------------------------------------------

const cache = new Map<string, ShellLayout>();

function read(key: string): ShellLayout {
  const hit = cache.get(key);
  if (hit) return hit;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    /* storage unavailable: the default arrangement */
  }
  const parsed = parseLayout(raw);
  cache.set(key, parsed);
  return parsed;
}

function write(key: string, layout: ShellLayout): void {
  cache.set(key, layout);
  try {
    window.localStorage.setItem(key, JSON.stringify(layout));
  } catch {
    /* quota / unavailable: kept in memory for this session */
  }
  emit();
}

// The scope a page already knows from its session (Home passes it), shared so
// the top row uses it at once instead of waiting for the spaces query. A
// space switch reloads the page, so it never goes stale.
let knownScope: string | null = null;

/** Who and where — the user and the active space. From the caller (a page
 * that has its session), else the one a page already shared, else the shared
 * spaces query (one small server read, cached). Null until known. */
function useLayoutScope(scope?: { userId: string; orgId: string }): string | null {
  const given = scope ? layoutKey(scope.userId, scope.orgId) : null;
  useEffect(() => {
    if (given && knownScope !== given) {
      knownScope = given;
      emit();
    }
  }, [given]);
  const shared = useSyncExternalStore(
    subscribe,
    () => knownScope,
    () => null,
  );
  const q = useQuery({
    queryKey: MY_SPACES_KEY,
    queryFn: listMySpaces,
    staleTime: 30_000,
    retry: 1,
    enabled: !given && !shared,
  });
  if (given) return given;
  if (shared) return shared;
  return q.data ? layoutKey(q.data.userId, q.data.activeOrgId) : null;
}

/**
 * The active space's arrangement, and a setter. Empty (the default order)
 * on the server, on the first paint and until the scope is known — so the
 * hydration render always matches.
 */
export function useShellLayout(scope?: {
  userId: string;
  orgId: string;
}): [ShellLayout, (next: (prev: ShellLayout) => ShellLayout) => void] {
  const key = useLayoutScope(scope);
  const layout = useSyncExternalStore(
    subscribe,
    () => (key ? read(key) : EMPTY_LAYOUT),
    () => EMPTY_LAYOUT,
  );
  const update = useCallback(
    (next: (prev: ShellLayout) => ShellLayout) => {
      if (key) write(key, next(read(key)));
    },
    [key],
  );
  return [layout, update];
}

// ---- edit mode ----------------------------------------------------------------

let editing = false;

export function setEditMode(on: boolean): void {
  if (editing === on) return;
  editing = on;
  emit();
}

export function useEditMode(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => editing,
    () => false,
  );
}
