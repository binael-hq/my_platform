"use client";

import { useEffect } from "react";

/**
 * Send an already-signed-in visitor of /login on to `to` with a FULL page load
 * (ARCHITECTURE.md #78) — in place of a server `redirect()`.
 *
 * WHY NOT redirect(): right after the password form signs someone in, Next
 * re-renders /login on the client (the action set the session cookies). A
 * server redirect from here to "/", followed by "/" redirecting again
 * (requireSession() → /no-organization, /set-password, /verify-email), is a
 * double redirect inside Next 16's client router, which crashes with React
 * error #310 ("This page couldn't load"). A full load makes every redirect a
 * plain HTTP one. `replace`, so /login does not stay in history.
 *
 * `to` is a same-origin path built on the server (landingAfterSignIn over the
 * sanitised `next`). Renders nothing.
 */
export function LeaveTo({ to }: { to: string }) {
  useEffect(() => {
    window.location.replace(to);
  }, [to]);
  return null;
}
