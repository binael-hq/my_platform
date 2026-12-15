"use client";

/**
 * Sharing a list (invite links, PR 5/5, ARCHITECTURE.md #57), opened from the
 * ☰ menu in the floating bar:
 *
 *   Invite       — managers: makes a one-time link (7 days, one person) and
 *                  offers "Send on WhatsApp" or "Copy".
 *   Open links   — managers: the links that can still be used, each with when
 *                  it expires and "Cancel" (by the link's id: this screen never
 *                  holds a code it did not just create).
 *   Members      — managers: everyone on the list by display name (never an
 *                  email), "Remove" for each member who is not a manager, and —
 *                  while others are on it — how a manager gets out (remove
 *                  everyone, then delete the list).
 *   Leave list   — members who are not managers, while someone else stays
 *                  (`leave_list_org`); allowed even when it is their only org.
 *
 * Every call names the LIST only; the server finds its org (share-core.ts).
 * Invite codes never leave this screen except inside the link itself.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n, type MessageKey } from "@/i18n";
import { runIntentAction } from "@/cortex/actions";
import { listSharingKey, useListSharing } from "@/lib/query/useShoppingSharing";
import { SHOPPING_ROUTE } from "../nav";
import type { List } from "../logic";
import {
  canRemove,
  inviteUrl,
  memberLabel,
  whatsappShareHref,
  type CreateInviteResult,
  type LeaveListResult,
  type OpenInvite,
  type RemoveMemberResult,
} from "../share";
import {
  Dialog,
  LoadingAnnouncement,
  RetryButton,
  SKELETON,
  WriteErrorBanner,
  useMounted,
  type WriteErrorCode,
} from "./shared";

const PRIMARY =
  "flex min-h-11 flex-1 items-center justify-center rounded-md bg-app-amber px-sm py-sm type-label text-on-fill interactive motion-safe:active:scale-[0.97]";
const SECONDARY =
  "flex min-h-11 flex-1 items-center justify-center rounded-md bg-hairline px-sm py-sm type-label text-ink interactive motion-safe:active:scale-[0.97]";
const DANGER_SMALL =
  "min-h-11 shrink-0 rounded-md px-sm type-label text-danger interactive motion-safe:active:scale-[0.97]";

const openInvitesKey = (listId: string) => ["shopping", "invites", listId] as const;

function Refusal({ text }: { text: string }) {
  return (
    <p role="alert" className="rounded-md bg-danger/10 px-sm py-xs type-label text-danger">
      {text}
    </p>
  );
}

function CloseButton({ onClose, disabled }: { onClose: () => void; disabled?: boolean }) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={onClose} disabled={disabled} className={SECONDARY}>
      {t("shopping.close")}
    </button>
  );
}

const CREATE_REFUSAL: Record<Extract<CreateInviteResult, { error: string }>["error"], MessageKey> = {
  notAllowed: "shopping.shareNotManager",
  tooMany: "shopping.inviteTooMany",
};

/** "Invite": make a link, then send it on WhatsApp or copy it. */
export function InviteDialog({ list, onClose }: { list: List; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const [link, setLink] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<MessageKey | null>(null);
  const [writeError, setWriteError] = useState<WriteErrorCode | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);

  async function create() {
    if (submitting) return;
    setSubmitting(true);
    setWriteError(null);
    setRefusal(null);
    const res = await runIntentAction("shopping.create_invite", { listId: list.id });
    if (!mounted.current) return;
    setSubmitting(false);
    if (!res.ok) {
      setWriteError(res.code);
      return;
    }
    const result = res.data as CreateInviteResult;
    if ("error" in result) {
      setRefusal(CREATE_REFUSAL[result.error]);
      return;
    }
    setLink(inviteUrl(window.location.origin, result.code));
    void queryClient.invalidateQueries({ queryKey: openInvitesKey(list.id) });
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  }

  const message = link
    ? t("shopping.inviteMessage").replace("{list}", list.name).replace("{link}", link)
    : "";

  return (
    <Dialog title={t("shopping.inviteTitle")} onClose={onClose}>
      <WriteErrorBanner code={writeError} />
      {refusal ? <Refusal text={t(refusal)} /> : null}
      {link ? (
        <>
          <p className="type-body text-muted">{t("shopping.inviteReady")}</p>
          <p dir="ltr" className="break-all rounded-md bg-hairline/50 px-sm py-xs type-label text-ink">
            {link}
          </p>
          <div className="flex gap-sm pt-xs">
            <a href={whatsappShareHref(message)} target="_blank" rel="noopener noreferrer" className={PRIMARY}>
              {t("shopping.inviteWhatsapp")}
            </a>
            <button type="button" onClick={() => void copy()} className={SECONDARY}>
              {t(copied === "yes" ? "shopping.inviteCopied" : "shopping.inviteCopy")}
            </button>
          </div>
          {copied === "failed" ? <Refusal text={t("shopping.inviteCopyFailed")} /> : null}
          <div className="flex pt-xs">
            <CloseButton onClose={onClose} />
          </div>
        </>
      ) : (
        <>
          <p className="type-body text-muted">{t("shopping.inviteBody")}</p>
          <div className="flex gap-sm pt-xs">
            {refusal ? null : (
              <button type="button" onClick={() => void create()} disabled={submitting} className={PRIMARY}>
                {t(submitting ? "shopping.inviteCreating" : "shopping.inviteCreate")}
              </button>
            )}
            <CloseButton onClose={onClose} disabled={submitting} />
          </div>
        </>
      )}
    </Dialog>
  );
}

/** "Open links": the links that can still be used, each with "Cancel". */
export function OpenLinksDialog({ listId, onClose }: { listId: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [writeError, setWriteError] = useState<WriteErrorCode | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const query = useQuery({
    queryKey: openInvitesKey(listId),
    queryFn: async (): Promise<OpenInvite[]> => {
      const res = await runIntentAction("shopping.list_open_invites", { listId });
      if (!res.ok) throw new Error(res.code);
      return (res.data as { links: OpenInvite[] }).links;
    },
  });
  const when = (iso: string) =>
    new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  async function revoke(linkId: string) {
    if (revoking) return;
    setRevoking(linkId);
    setWriteError(null);
    const res = await runIntentAction("shopping.revoke_invite", { linkId });
    setRevoking(null);
    if (!res.ok) {
      setWriteError(res.code);
      return;
    }
    queryClient.setQueryData<OpenInvite[]>(openInvitesKey(listId), (prev) =>
      prev?.filter((l) => l.id !== linkId),
    );
  }

  const links = query.data ?? [];
  return (
    <Dialog title={t("shopping.openLinksTitle")} onClose={onClose}>
      <WriteErrorBanner code={writeError} />
      {query.isLoading ? (
        <>
          <LoadingAnnouncement />
          <div className={`h-16 w-full ${SKELETON}`} aria-hidden="true" />
        </>
      ) : query.isError ? (
        <div className="flex flex-col items-center gap-xs">
          <p className="type-label text-muted">{t("shopping.loadFailed")}</p>
          <RetryButton onRetry={query.refetch} />
        </div>
      ) : links.length === 0 ? (
        <p className="type-body text-muted">{t("shopping.openLinksEmpty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {links.map((l, i) => (
            <li key={l.id} className="flex items-center gap-sm py-xs">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="type-label text-ink">
                  {t("shopping.openLinkName").replace("{n}", String(links.length - i))}
                </span>
                <span className="type-label text-muted">
                  {t("shopping.openLinkExpires").replace("{when}", when(l.expiresAt))}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void revoke(l.id)}
                disabled={revoking !== null}
                className={DANGER_SMALL}
              >
                {t("shopping.openLinkRevoke")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex pt-xs">
        <CloseButton onClose={onClose} />
      </div>
    </Dialog>
  );
}

const REMOVE_REFUSAL: Record<Extract<RemoveMemberResult, { error: string }>["error"], MessageKey> = {
  manager: "shopping.removeRefusedManager",
  self: "shopping.removeRefusedSelf",
  notFound: "shopping.removeRefusedNotFound",
  notAllowed: "shopping.shareNotManager",
};

/** "Members": names, and "Remove" (asks first) for each non-manager but me. */
export function MembersDialog({ listId, onClose }: { listId: string; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { data, isLoading, isError, refetch } = useListSharing(listId);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState<WriteErrorCode | null>(null);
  const [refusal, setRefusal] = useState<MessageKey | null>(null);

  async function remove(userId: string) {
    if (busy) return;
    setBusy(true);
    setWriteError(null);
    setRefusal(null);
    const res = await runIntentAction("shopping.remove_member", { listId, userId });
    setBusy(false);
    setConfirmId(null);
    if (!res.ok) {
      setWriteError(res.code);
      return;
    }
    const result = res.data as RemoveMemberResult;
    if ("error" in result) setRefusal(REMOVE_REFUSAL[result.error]);
    void queryClient.invalidateQueries({ queryKey: listSharingKey(listId) });
  }

  const members = data?.members ?? [];
  // A manager does not "leave" a list someone else is still on: say how to go.
  const othersOnList = members.some((m) => !m.isSelf);
  return (
    <Dialog title={t("shopping.membersTitle")} onClose={onClose}>
      <WriteErrorBanner code={writeError} />
      {refusal ? <Refusal text={t(refusal)} /> : null}
      {data?.canManage && othersOnList ? (
        <p className="type-label text-muted">{t("shopping.managerLeaveHint")}</p>
      ) : null}
      {isLoading ? (
        <>
          <LoadingAnnouncement />
          <div className={`h-16 w-full ${SKELETON}`} aria-hidden="true" />
        </>
      ) : isError ? (
        <div className="flex flex-col items-center gap-xs">
          <p className="type-label text-muted">{t("shopping.loadFailed")}</p>
          <RetryButton onRetry={refetch} />
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {members.map((m) => {
            const name = memberLabel(m, t("shopping.memberNoName"));
            return (
              <li key={m.userId} className="flex min-h-11 items-center gap-sm py-xs">
                <span className="min-w-0 flex-1 truncate type-body text-ink">{name}</span>
                {m.isSelf ? <span className="shrink-0 type-label text-muted">{t("shopping.memberYou")}</span> : null}
                {m.isManager ? (
                  <span className="shrink-0 type-label text-muted">{t("shopping.memberManager")}</span>
                ) : null}
                {canRemove(m) ? (
                  confirmId === m.userId ? (
                    <button
                      type="button"
                      onClick={() => void remove(m.userId)}
                      disabled={busy}
                      aria-label={`${t("shopping.memberRemoveConfirm")}: ${name}`}
                      className="min-h-11 shrink-0 rounded-md bg-danger px-sm type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
                    >
                      {t("shopping.memberRemoveConfirm")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmId(m.userId)}
                      disabled={busy}
                      aria-label={`${t("shopping.memberRemove")}: ${name}`}
                      className={DANGER_SMALL}
                    >
                      {t("shopping.memberRemove")}
                    </button>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex pt-xs">
        <CloseButton onClose={onClose} disabled={busy} />
      </div>
    </Dialog>
  );
}

const LEAVE_REFUSAL: Record<Extract<LeaveListResult, { error: string }>["error"], MessageKey> = {
  manager: "shopping.managerLeaveHint",
  soleMember: "shopping.leaveRefusedSoleMember",
  notMember: "shopping.noAccessTitle",
  notList: "shopping.leaveRefusedNotList",
};

/** "Leave list": asks first; then a full load back to "My lists". */
export function LeaveListDialog({ list, onClose }: { list: List; onClose: () => void }) {
  const { t } = useI18n();
  const mounted = useMounted();
  const [submitting, setSubmitting] = useState(false);
  const [writeError, setWriteError] = useState<WriteErrorCode | null>(null);
  const [refusal, setRefusal] = useState<MessageKey | null>(null);

  async function confirm() {
    if (submitting) return;
    setSubmitting(true);
    setWriteError(null);
    setRefusal(null);
    const res = await runIntentAction("shopping.leave_list", { listId: list.id });
    if (!mounted.current) return;
    if (!res.ok) {
      setSubmitting(false);
      setWriteError(res.code);
      return;
    }
    const result = res.data as LeaveListResult;
    if ("error" in result) {
      setSubmitting(false);
      setRefusal(LEAVE_REFUSAL[result.error]);
      return;
    }
    // FULL load: the list's org may have been the active one.
    window.location.assign(SHOPPING_ROUTE);
  }

  return (
    <Dialog title={t("shopping.leaveTitle")} onClose={onClose}>
      <WriteErrorBanner code={writeError} />
      {refusal ? (
        <Refusal text={t(refusal)} />
      ) : (
        <p className="type-body text-muted">{t("shopping.leaveBody").replace("{name}", list.name)}</p>
      )}
      <div className="flex gap-sm pt-xs">
        {refusal ? null : (
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={submitting}
            className="flex min-h-11 flex-1 items-center justify-center rounded-md bg-danger py-sm type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
          >
            {t("shopping.leaveConfirm")}
          </button>
        )}
        <CloseButton onClose={onClose} disabled={submitting} />
      </div>
    </Dialog>
  );
}
