import type { ReactNode } from "react";
import { Wordmark } from "@/components/shell/Wordmark";

/**
 * The BARE layout — for screens that must not be wrapped in the app shell.
 *
 * The screens here are the ones you reach before (or without) an org to work
 * in: `/login` (sign in / sign up), `/forgot-password`, `/set-password`,
 * `/join` (a staff first-login link), `/i/<code>` (an invite link — public;
 * ARCHITECTURE.md #63) and `/no-organization` (signed in, but no org). The
 * group's `/confirm` and `/google-linked` are route handlers that only
 * redirect and render nothing. All of these would be wrong inside AppShell: it renders
 * a header, an app-tabs row of installed tools, a bottom nav and an AI button —
 * an entire product's chrome around a form you must complete BEFORE any of it
 * means anything. It also crushed the form into a ~40px column, which is how we
 * noticed.
 *
 * The `(auth)` group name changes NO url: `/login` is still `/login`.
 *
 * Chrome here is the wordmark and nothing else — no nav, no tabs, no AI button,
 * no bell, no search. It is the same {@link Wordmark} component the shell header
 * renders, not a copy.
 *
 * Layout: one centred column, capped at 400px so the fields stay a comfortable
 * measure on desktop while going full-width on a 375px phone. `min-h-dvh` +
 * `justify-center` centres it vertically, and `py-xl` keeps it off the edges when
 * the viewport is short (or the keyboard is up), because padding on a centred
 * flex column still bounds it once content exceeds the height. Direction is
 * inherited from `<html dir>` — the root layout sets it per locale, so this is
 * RTL in Hebrew without doing anything here.
 */
export default function AuthGroupLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[400px] flex-col justify-center gap-xl px-lg py-xl">
      <div className="flex justify-center">
        <Wordmark />
      </div>
      {children}
    </main>
  );
}
