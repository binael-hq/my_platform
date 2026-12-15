"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { useI18n } from "@/i18n";
import { contactLabel } from "@/lib/staff-email";
import { MEMBER_ONLY, inviteAuthHref, type InvitePageState } from "@/lib/invite-links";
import type { BusinessInviteState } from "@/lib/org-join";
import {
  joinInviteAction,
  requestOrgJoinAction,
  signOutForInviteAction,
  type JoinInviteState,
  type RequestOrgJoinState,
} from "./actions";

const PRIMARY =
  "flex min-h-11 w-full items-center justify-center rounded-md bg-accent px-md py-xs type-heading text-on-fill interactive touch-manipulation motion-safe:active:scale-[0.97]";
const SECONDARY =
  "flex min-h-11 w-full items-center justify-center rounded-md bg-hairline px-md py-xs type-heading text-ink interactive touch-manipulation motion-safe:active:scale-[0.97]";
const QUIET =
  "min-h-11 text-center type-label text-muted underline-offset-4 hover:text-ink hover:underline";

const INITIAL: JoinInviteState = { error: null };
const INITIAL_REQUEST: RequestOrgJoinState = { error: null, sent: false };

function PendingButton({
  idle,
  busy,
  className,
}: {
  idle: string;
  busy: string;
  className: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={className}>
      {pending ? busy : idle}
    </button>
  );
}

/** "Continue" (or "open the list" for one who already joined): the only way to join. */
function JoinForm({ code, idleKey }: { code: string; idleKey: "invite.continue" | "invite.alreadyMember" }) {
  const { t } = useI18n();
  const [state, formAction] = useActionState(joinInviteAction, INITIAL);
  return (
    <form action={formAction} className="flex w-full flex-col gap-sm">
      <input type="hidden" name="code" value={code} />
      {/* The "already joined" button opens the list ONLY for a member: the
          server then never joins and never uses the link (actions.ts). */}
      {idleKey === "invite.alreadyMember" ? <input type="hidden" name="mode" value={MEMBER_ONLY} /> : null}
      {state.error ? (
        <p role="alert" className="rounded-md bg-card px-sm py-xs text-center type-body text-ink">
          {t(state.error)}
        </p>
      ) : null}
      <PendingButton
        idle={t(idleKey)}
        busy={t("invite.joining")}
        className={idleKey === "invite.continue" ? PRIMARY : QUIET}
      />
    </form>
  );
}

/** "<inviter> invited you to the list '<list>'" — names only, nothing from the list. */
function Headline({ listName, inviterName }: { listName: string; inviterName: string | null }) {
  const { t } = useI18n();
  const text = inviterName
    ? t("invite.title").replace("{inviter}", inviterName).replace("{list}", listName)
    : t("invite.titleNoInviter").replace("{list}", listName);
  return <h1 className="text-center type-title text-ink">{text}</h1>;
}

/** "<inviter> invited you to join '<business>'" — names only. */
function BusinessHeadline({ orgName, inviterName }: { orgName: string; inviterName: string | null }) {
  const { t } = useI18n();
  const text = inviterName
    ? t("invite.businessTitle").replace(/\{inviter\}|\{org\}/g, (m) => (m === "{org}" ? orgName : inviterName))
    : t("invite.businessTitleNoInviter").replace("{org}", () => orgName);
  return <h1 className="text-center type-title text-ink">{text}</h1>;
}

/**
 * "Continue" on a business's link: sends a REQUEST (never a membership). Once
 * sent, the form gives way to "Request sent — waiting for the manager".
 */
function RequestForm({ code }: { code: string }) {
  const { t } = useI18n();
  const [state, formAction] = useActionState(requestOrgJoinAction, INITIAL_REQUEST);
  if (state.sent) {
    return (
      <div className="flex flex-col gap-sm text-center">
        <p role="status" className="rounded-md bg-card px-sm py-xs type-heading text-ink">
          {t("invite.requestSent")}
        </p>
        <p className="type-body text-muted">{t("invite.requestSentHint")}</p>
        <Link href="/" className={SECONDARY}>
          {t("invite.toApp")}
        </Link>
      </div>
    );
  }
  return (
    <form action={formAction} className="flex w-full flex-col gap-sm">
      <input type="hidden" name="code" value={code} />
      {state.error ? (
        <p role="alert" className="rounded-md bg-card px-sm py-xs text-center type-body text-ink">
          {t(state.error)}
        </p>
      ) : null}
      <PendingButton idle={t("invite.continue")} busy={t("invite.requesting")} className={PRIMARY} />
    </form>
  );
}

/** Who is signed in, with a way out — so a shared phone does not ask as the wrong person. */
function SignedInAs({ code, signedInAs }: { code: string; signedInAs: string | null }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-2xs text-center">
      <p className="type-label text-muted">
        {t("invite.signedInAs")}{" "}
        <span dir="ltr" className="text-ink">
          {contactLabel(signedInAs)}
        </span>
      </p>
      <form action={signOutForInviteAction}>
        <input type="hidden" name="code" value={code} />
        <PendingButton idle={t("invite.signOut")} busy={t("invite.signingOut")} className={QUIET} />
      </form>
    </div>
  );
}

/** The /i/<code> screen. See page.tsx: rendering it never joins. */
export function InviteView({
  state,
  code,
  signedInAs,
}: {
  state: InvitePageState | BusinessInviteState;
  /** The code, only when it has a code's shape; otherwise "". */
  code: string;
  /** The signed-in account's email (theirs, not the inviter's), or null. */
  signedInAs: string | null;
}) {
  const { t } = useI18n();

  if (state.kind === "unavailable") {
    return (
      <p role="alert" className="rounded-md bg-card px-sm py-xs text-center type-body text-muted">
        {t("invite.unavailable")}
      </p>
    );
  }

  if (state.kind === "invalid") {
    return (
      <div className="flex flex-col gap-lg text-center">
        <p role="alert" className="type-body text-ink">
          {t("invite.invalid")}
        </p>
        {/* Someone who already joined may open the same link again later.
            This button never joins: it opens the list for a member only, and
            everyone else gets this same line again. */}
        {state.signedIn && code ? <JoinForm code={code} idleKey="invite.alreadyMember" /> : null}
        <Link href="/" className={QUIET}>
          {t("invite.toApp")}
        </Link>
      </div>
    );
  }

  if (state.kind === "businessSignedOut") {
    return (
      <div className="flex flex-col gap-lg">
        <header className="flex flex-col gap-2xs text-center">
          <BusinessHeadline orgName={state.orgName} inviterName={state.inviterName} />
          <p className="type-body text-muted">{t("invite.businessSignInHint")}</p>
        </header>
        <div className="flex flex-col gap-sm">
          <Link href={inviteAuthHref(code, "login")} className={PRIMARY}>
            {t("invite.signIn")}
          </Link>
          <Link href={inviteAuthHref(code, "signup")} className={SECONDARY}>
            {t("invite.signUp")}
          </Link>
        </div>
      </div>
    );
  }

  if (state.kind === "businessSignedIn") {
    return (
      <div className="flex flex-col gap-lg">
        <header className="flex flex-col gap-2xs text-center">
          <BusinessHeadline orgName={state.orgName} inviterName={state.inviterName} />
          <p className="type-body text-muted">{t("invite.businessApprovalHint")}</p>
        </header>
        <RequestForm code={code} />
        <SignedInAs code={code} signedInAs={signedInAs} />
      </div>
    );
  }

  if (state.kind === "signedOut") {
    return (
      <div className="flex flex-col gap-lg">
        <header className="flex flex-col gap-2xs text-center">
          <Headline listName={state.listName} inviterName={state.inviterName} />
          <p className="type-body text-muted">{t("invite.signInHint")}</p>
        </header>
        <div className="flex flex-col gap-sm">
          <Link href={inviteAuthHref(code, "login")} className={PRIMARY}>
            {t("invite.signIn")}
          </Link>
          <Link href={inviteAuthHref(code, "signup")} className={SECONDARY}>
            {t("invite.signUp")}
          </Link>
        </div>
      </div>
    );
  }

  // Signed in: "Continue" joins. Who is signed in is shown, with a way out, so a
  // shared phone does not join the wrong person (the /join pattern).
  return (
    <div className="flex flex-col gap-lg">
      <header className="flex flex-col gap-2xs text-center">
        <Headline listName={state.listName} inviterName={state.inviterName} />
      </header>
      <JoinForm code={code} idleKey="invite.continue" />
      <div className="flex flex-col items-center gap-2xs text-center">
        <p className="type-label text-muted">
          {t("invite.signedInAs")}{" "}
          <span dir="ltr" className="text-ink">
            {contactLabel(signedInAs)}
          </span>
        </p>
        <form action={signOutForInviteAction}>
          <input type="hidden" name="code" value={code} />
          <PendingButton idle={t("invite.signOut")} busy={t("invite.signingOut")} className={QUIET} />
        </form>
      </div>
    </div>
  );
}
