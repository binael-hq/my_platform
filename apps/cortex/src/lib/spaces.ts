/**
 * Spaces vs. lists (ARCHITECTURE.md #70). Pure: no server imports, so the
 * smoke test (lib/__demo__/spaces-smoke.ts) drives exactly this.
 *
 * Every org has a `kind`:
 *   - `personal` — the user's own space (#66), shown as "General".
 *   - `general`  — a business or space the user made (home, restaurant…).
 *   - anything else (`shopping_list`, later `training_plan`) — a LIST. A list
 *     is not a space: it never shows in the org switcher, and it is never the
 *     active org. "My lists" in the shopping tool reads lists on its own.
 *
 * Training plans are still `general` today, so they are spaces by this rule
 * (the training tool opens a plan by making it the active org).
 */

/** The org kinds that are spaces: the only ones shown and the only ones active. */
export function isSpaceKind(kind: string | null | undefined): boolean {
  return kind === "personal" || kind === "general";
}

/** One of the caller's memberships, as requireSession() reads it. */
export interface ActiveOrgCandidate {
  organization_id: string;
  organizations: { kind: string } | null;
}

/**
 * Which membership is the ACTIVE org. Memberships come EARLIEST FIRST and only
 * the caller's own (requireSession's read); the cookie is only ever matched
 * against them, never trusted on its own.
 *
 *  1. The cookie names one of these memberships AND it is a space → it.
 *  2. The cookie is set but names a list, or an org the user is no longer in →
 *     back to the personal space.
 *  3. No cookie (first visit) → the earliest `general` org (a new employee lands
 *     in their business, #66), else the personal space.
 *  4. Last resort, only when there is no space at all (the personal-space
 *     safety net failed): the earliest membership, as before.
 */
export function pickActiveOrg<T extends ActiveOrgCandidate>(
  memberships: readonly T[],
  cookie: string | null | undefined,
): T | undefined {
  const personal = memberships.find((m) => m.organizations?.kind === "personal");
  if (cookie) {
    const chosen = memberships.find((m) => m.organization_id === cookie);
    if (chosen && isSpaceKind(chosen.organizations?.kind)) return chosen;
    if (personal) return personal;
  }
  return (
    memberships.find((m) => m.organizations?.kind === "general") ??
    personal ??
    memberships[0]
  );
}

/** Why a space name was refused (#74). */
export type SpaceNameError = "empty" | "tooLong" | "nameExists";

/** What the fan calls the personal space, in every language. A business may
 * not be renamed to it, or the fan would show two of them. */
const RESERVED_NAMES = ["כללי", "general"];

export function isReservedSpaceName(name: string): boolean {
  return RESERVED_NAMES.includes(name.trim().toLowerCase());
}

/** The longest name the database takes (organizations_name_len_chk). */
export const SPACE_NAME_MAX = 200;

/**
 * A space name as it will be saved: trimmed, not empty, at most
 * SPACE_NAME_MAX characters. The same rule the database enforces, checked first
 * so the user gets a translated line instead of a failed write.
 */
export function normalizeSpaceName(
  raw: unknown,
): { ok: true; name: string } | { ok: false; error: SpaceNameError } {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name.length === 0) return { ok: false, error: "empty" };
  if ([...name].length > SPACE_NAME_MAX) return { ok: false, error: "tooLong" };
  return { ok: true, name };
}
