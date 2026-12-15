/**
 * Where a user lands after signing in / signing up (ARCHITECTURE.md #53).
 *
 * `/login?next=/i/<code>` (the invite links, coming next) must bring the user
 * back to that path after login, signup, fingerprint, or the forced
 * "choose a password" screen. Every `next` is sanitised by lib/safe-next.ts —
 * the ONE rule; nothing here re-implements it. Unsafe or absent → "/", exactly
 * the landing every flow had before.
 *
 * Pure, no server imports: used by server actions, the login page and a smoke test.
 */
import { safeRelativePath } from "./safe-next";
import { mustSetPassword } from "./pending-password";

/** A raw `next` (URL param or form field) → a same-origin path, default "/". */
export function readNext(raw: unknown): string {
  return safeRelativePath(typeof raw === "string" ? raw : null, "/");
}

/**
 * The landing for a just-authenticated user, given an ALREADY-SANITISED `next`.
 *
 * With `next` = "/" this is "/" — unchanged behaviour: requireSession() there
 * sends a "no password yet" account to /set-password?required=1 by itself.
 * With a real `next`, such an account goes straight to the forced set-password
 * screen CARRYING `next` (requireSession's own redirect would drop it), and that
 * screen continues to `next` once a password is saved.
 *
 * Never /login itself (#72): a signed-in user is sent ON from /login, so a
 * `next` of /login (`/login?next=/login`) would reload the page forever — the
 * landing becomes "/" instead.
 */
export function landingAfterSignIn(
  user: { app_metadata?: Record<string, unknown> | null } | null | undefined,
  rawNext: string,
): string {
  const next = isLoginPath(rawNext) ? "/" : rawNext;
  if (next !== "/" && mustSetPassword(user)) {
    return `/set-password?required=1&next=${encodeURIComponent(next)}`;
  }
  return next;
}

/** Whether a same-origin path is the /login page (any query or hash). */
function isLoginPath(path: string): boolean {
  return new URL(path, "http://x").pathname.replace(/\/+$/, "") === "/login";
}

/** `/login` keeping `next` — the fingerprint button's landing after sign-in. */
export function loginPathWithNext(next: string): string {
  return next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}
