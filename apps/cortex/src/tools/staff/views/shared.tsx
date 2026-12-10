"use client";

/**
 * Pieces shared by the staff tool's three sections (Members / Add / Roles):
 * the header, the role-name translation, the first-login link panel + its hook,
 * and the "no password yet" list. Moved here unchanged from the old single
 * FullScreen when the tool got its floating section bar.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { runIntentAction, type IntentResult } from "@/cortex/actions";
import { useI18n } from "@/i18n";
import { ChevronIcon, InfoIcon } from "@/components/icons";
import { formatIsraeliMobile, whatsappLink } from "@/lib/israeli-phone";
import type { Member } from "../logic";
import type { StaffLoginLink } from "../login-link-core";
import { fallbackName } from "@/lib/staff-email";

/** The failure codes a write can come back with (from {@link IntentResult}). */
export type WriteErrorCode = Extract<IntentResult, { ok: false }>["code"];

/** Muted placeholder block for the loading skeleton. */
export const SKELETON = "rounded-md bg-hairline motion-safe:animate-pulse";

export const FIELD_CLASS =
  "min-h-11 w-full rounded-md bg-card px-sm py-xs type-body text-ink outline-none placeholder:text-muted interactive";

/** A member's display name, falling back to the email's local part (or the phone,
 * for an internal address — #48) when unset. */
export function memberName(m: Pick<Member, "displayName" | "email">): string {
  return m.displayName || fallbackName(m.email);
}

/**
 * A role's name for the screen. The two roles every org is created with are
 * stored in English ("Admin" / "Member" — packages/auth, and the DB's
 * set_member_role resolves "Member" by that name, so the STORED name must not
 * change); they are SHOWN translated. A role the org named itself is shown as typed.
 */
export function useRoleLabel(): (name: string) => string {
  const { t } = useI18n();
  return useCallback(
    (name: string) =>
      name === "Admin" ? t("staff.roleAdmin") : name === "Member" ? t("staff.roleMember") : name,
    [t],
  );
}

/** Back button + title (+ the tool's name above it) — the shifts tools' header. */
export function StaffHeader({ title }: { title: string }) {
  const { t, dir } = useI18n();
  const router = useRouter();
  return (
    <div className="flex items-center gap-xs">
      <button
        type="button"
        onClick={() => router.back()}
        aria-label={t("common.back")}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-card text-ink interactive motion-safe:active:scale-[0.97]"
      >
        <ChevronIcon style={{ transform: dir === "rtl" ? "scaleX(-1)" : undefined }} />
      </button>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate type-label text-muted">{t("staff.name")}</span>
        <h1 className="truncate type-title text-ink">{title}</h1>
      </div>
    </div>
  );
}

/** The red alert line used for every failure on these screens. */
export function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-xs rounded-md bg-danger/10 px-sm py-xs type-label text-danger"
    >
      <InfoIcon width={18} height={18} aria-hidden className="mt-2xs shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** Cache key for the userIds that may still get a first-login link. */
export const PENDING_LOGINS_KEY = ["staff", "pendingLogins"] as const;

/** Who may get a link (empty for a non-manager — the server gates it on
 * members.manage): `pending` = "no password yet" ("send login link again"),
 * `reset` = a phone-only employee with a password ("send a reset link", #48). */
export function usePendingLogins(): { pending: ReadonlySet<string>; reset: ReadonlySet<string> } {
  const query = useQuery({
    queryKey: PENDING_LOGINS_KEY,
    queryFn: async (): Promise<{ userIds: string[]; resetUserIds: string[] }> => {
      const res = await runIntentAction("staff.list_pending_logins", {});
      if (!res.ok) throw new Error(res.code);
      return res.data as { userIds: string[]; resetUserIds: string[] };
    },
  });
  return useMemo(
    () => ({
      pending: new Set(query.data?.userIds ?? []),
      reset: new Set(query.data?.resetUserIds ?? []),
    }),
    [query.data],
  );
}

/** True while mounted — guards a setState that resolves after an await. */
export function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

/** The panel shown after a first-login link is created: WhatsApp + copy. */
export function LoginLinkPanel({
  name,
  result,
  onClose,
}: {
  name: string;
  result: StaffLoginLink;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");

  const message = t(result.reset ? "staff.resetLinkMessage" : "staff.loginLinkMessage")
    .replace("{name}", name)
    .replace("{org}", result.orgName)
    .replace("{link}", result.link);
  // With the employee's mobile: a chat with them. Without: WhatsApp's contact
  // picker with the text ready.
  const whatsappHref = whatsappLink(message, result.phone);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(result.link);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };

  return (
    <div className="flex flex-col gap-xs rounded-md bg-card px-sm py-sm">
      <p className="type-heading text-ink">
        {t(result.reset ? "staff.resetLinkTitle" : "staff.loginLinkTitle").replace("{name}", name)}
      </p>
      {result.phone ? (
        <p className="type-label text-muted">
          {t("staff.loginLinkTo")}{" "}
          <span dir="ltr">{formatIsraeliMobile(result.phone)}</span>
        </p>
      ) : null}
      <p className="type-label text-muted">
        {t(result.reset ? "staff.resetLinkHint" : "staff.loginLinkHint").replace(
          "{minutes}",
          String(result.expiresInMinutes),
        )}
      </p>
      <p className="break-all type-caption text-muted" dir="ltr">
        {result.link}
      </p>
      <div className="flex flex-wrap gap-xs">
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-md bg-app-teal px-sm py-xs type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
        >
          {t("staff.loginLinkWhatsApp")}
        </a>
        <button
          type="button"
          onClick={copyLink}
          className="rounded-md bg-app-teal/15 px-sm py-xs type-label text-app-teal interactive motion-safe:active:scale-[0.97]"
        >
          {t("staff.loginLinkCopy")}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-sm py-xs type-label text-muted interactive"
        >
          {t("staff.loginLinkClose")}
        </button>
      </div>
      {copy === "copied" ? (
        <p role="status" className="type-label text-success">
          {t("staff.loginLinkCopied")}
        </p>
      ) : copy === "failed" ? (
        <p role="alert" className="type-label text-danger">
          {t("staff.loginLinkCopyFailed")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The first-login link flow: ONE panel at a time, anchored to a key (the add
 * form's "new", or a member row's membershipId). `issue` calls
 * `staff.issue_login_link`; `renderPanel(anchor)` draws the busy line, the panel
 * or the error for that anchor (null for any other).
 */
export function useLoginLink() {
  const { t } = useI18n();
  const mounted = useMounted();
  const [anchor, setAnchor] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [result, setResult] = useState<StaffLoginLink | null>(null);
  const [error, setError] = useState<WriteErrorCode | null>(null);
  const [busy, setBusy] = useState(false);

  const issue = useCallback(
    async (userId: string, nextAnchor: string, nextName: string) => {
      setAnchor(nextAnchor);
      setName(nextName);
      setResult(null);
      setError(null);
      setBusy(true);
      try {
        const res = await runIntentAction("staff.issue_login_link", { userId });
        if (!mounted.current) return;
        if (res.ok) setResult(res.data as StaffLoginLink);
        else setError(res.code);
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [mounted],
  );

  const close = useCallback(() => {
    setAnchor(null);
    setResult(null);
    setError(null);
  }, []);

  const renderPanel = (forAnchor: string): ReactNode => {
    if (anchor !== forAnchor) return null;
    if (busy) {
      return (
        <p role="status" className="type-label text-muted">
          {t("staff.loginLinkCreating")}
        </p>
      );
    }
    if (result) return <LoginLinkPanel name={name} result={result} onClose={close} />;
    if (error) {
      return (
        <ErrorLine>
          {error === "loginLinkNotEligible"
            ? t("staff.loginLinkNotEligible")
            : t("staff.loginLinkFailed")}
        </ErrorLine>
      );
    }
    return null;
  };

  return { issue, renderPanel, busy };
}
