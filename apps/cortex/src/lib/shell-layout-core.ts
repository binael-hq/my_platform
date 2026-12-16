/**
 * The user's own arrangement of a space (ARCHITECTURE.md #76) — pure, so the
 * smoke test drives exactly this. Two separate orders and one set:
 *
 *   - `tabs`:   the order of the tool words in the top row;
 *   - `cards`:  the order of the windows on Home;
 *   - `hidden`: windows hidden from Home (the tool stays in the space and in
 *     the top row — hiding is not removing).
 *
 * Saved per user AND per space (lib/shell-layout.ts keeps it on the device,
 * like pinning). A saved list only ORDERS what is installed: an id that is no
 * longer installed is ignored, and a newly installed tool is appended in the
 * default order. Nothing here ever installs or removes anything.
 */
export interface ShellLayout {
  tabs: string[];
  cards: string[];
  hidden: string[];
}

export const EMPTY_LAYOUT: ShellLayout = { tabs: [], cards: [], hidden: [] };

/** Keep only a de-duplicated list of strings; anything else → []. */
function cleanIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of value) {
    if (typeof v === "string" && v.length > 0 && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

/** Parse what was saved; never throws, old or broken data → empty. */
export function parseLayout(raw: string | null | undefined): ShellLayout {
  if (!raw) return EMPTY_LAYOUT;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (!v || typeof v !== "object") return EMPTY_LAYOUT;
    return { tabs: cleanIds(v.tabs), cards: cleanIds(v.cards), hidden: cleanIds(v.hidden) };
  } catch {
    return EMPTY_LAYOUT;
  }
}

/**
 * `ids` (what is installed, in the default order) arranged by `saved`: first
 * the saved ones that are still there, in saved order, then the rest in their
 * default order.
 */
export function applyOrder(ids: readonly string[], saved: readonly string[]): string[] {
  const present = new Set(ids);
  const first = saved.filter((id) => present.has(id));
  const placed = new Set(first);
  return [...first, ...ids.filter((id) => !placed.has(id))];
}

/** Move the item at `from` to index `to` (clamped). Returns a new array. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  const at = Math.max(0, Math.min(to, next.length));
  next.splice(at, 0, item as T);
  return next;
}

/** Show `id` if hidden, hide it if shown. */
export function toggleHidden(layout: ShellLayout, id: string): ShellLayout {
  const hidden = layout.hidden.includes(id)
    ? layout.hidden.filter((h) => h !== id)
    : [...layout.hidden, id];
  return { ...layout, hidden };
}

/** The storage key: one arrangement per user per space. */
export function layoutKey(userId: string, orgId: string): string {
  return `cortex.layout.${userId}.${orgId}`;
}
