"use client";

import { useState, useTransition } from "react";
import { useI18n } from "@/i18n";
import { signOutAction } from "@/app/(app)/profile/actions";
import { createPersonalSpaceAction } from "./actions";

/**
 * Client body: a safety net only (ARCHITECTURE.md #71). A short line, "Create
 * personal space" (the #66 mechanism, through ./actions.ts) and "Sign out"
 * (the profile's sign-out action, as /verify-email uses it). See page.tsx for
 * why this state exists.
 *
 * No `<main>` and no centring of its own — the `(auth)` layout owns both. It
 * previously rendered its own `<main>` nested inside AppShell's, which was both
 * invalid HTML and wrapped a "you have no organization" message in a shell full
 * of tools the user cannot reach.
 *
 * Type roles only: `text-lg` / `text-sm` do not resolve (`--text-*: initial`).
 */
export function NoOrganizationView() {
  const { t } = useI18n();
  const [creating, start] = useTransition();
  const [failed, setFailed] = useState(false);

  // On success the action redirects and the page navigates away; it only
  // RETURNS on failure. A network error is a failure too.
  const create = () =>
    start(async () => {
      setFailed(false);
      try {
        if ((await createPersonalSpaceAction()) === "failed") setFailed(true);
      } catch {
        setFailed(true);
      }
    });

  return (
    <div className="flex w-full flex-col gap-md text-center">
      <div className="flex flex-col gap-xs">
        <h1 className="type-title text-ink">{t("session.noOrgTitle")}</h1>
        <p className="type-body text-muted">{t("session.noOrgHint")}</p>
      </div>
      <button
        type="button"
        onClick={create}
        disabled={creating}
        className="min-h-11 w-full rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]"
      >
        {creating ? t("session.noOrgCreating") : t("session.noOrgCreate")}
      </button>
      {failed ? (
        <p role="alert" className="type-label text-danger">
          {t("session.noOrgCreateFailed")}
        </p>
      ) : null}
      <form action={signOutAction} className="flex justify-center">
        <button type="submit" className="type-label text-muted interactive">
          {t("session.noOrgSignOut")}
        </button>
      </form>
    </div>
  );
}
