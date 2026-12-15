"use client";

/**
 * Staff — the JOIN section (?view=join, ARCHITECTURE.md #68): the business's
 * join link and the requests waiting for the manager.
 *
 *   The link — WhatsApp / copy / QR, "new link" (the old one stops working)
 *              and "cancel link". One open link per business.
 *   Requests — name, phone, email (the database returns contacts only to an
 *              admin of a business, #60) and Approve / Reject. Approving adds
 *              the person exactly as "Add employee" does (the Member role).
 *
 * Mounted only while this section is open (FullScreen), so the link is read
 * only when the manager looks at it.
 *
 * Every call goes through `runIntentAction` (ctx from the session; the org is
 * ALWAYS the active one; a decision only for a request of the active org) to one database function that checks members.manage
 * in that org. This screen decides nothing; it shows the answers.
 */
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { runIntentAction } from "@/cortex/actions";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { QrCode } from "@/components/QrCode";
import { formatIsraeliMobile } from "@/lib/israeli-phone";
import { orgJoinUrl } from "@/lib/org-join";
import { STAFF_MEMBERS_KEY } from "@/lib/query/useStaffMembers";
import type { JoinDecisionRefusal, JoinLinkRefusal, JoinRequest } from "../join-requests-core";
import { ErrorLine, SKELETON, StaffHeader, useMounted } from "./shared";

export const JOIN_LINK_KEY = ["staff", "joinLink"] as const;
export const JOIN_REQUESTS_KEY = ["staff", "joinRequests"] as const;

const PRIMARY =
  "flex min-h-11 flex-1 items-center justify-center rounded-pill bg-app-teal px-md py-xs type-label text-on-fill interactive motion-safe:active:scale-[0.97] disabled:opacity-60";
const SECONDARY =
  "flex min-h-11 flex-1 items-center justify-center rounded-pill bg-hairline px-md py-xs type-label text-ink interactive motion-safe:active:scale-[0.97] disabled:opacity-60";
const QUIET =
  "min-h-11 px-xs type-label text-muted underline-offset-4 hover:text-ink hover:underline interactive disabled:opacity-60";

const LINK_REFUSAL: Record<JoinLinkRefusal, MessageKey> = {
  notAllowed: "staff.joinNotAllowed",
  notBusiness: "staff.joinNotBusiness",
};
const DECISION_REFUSAL: Record<JoinDecisionRefusal, MessageKey> = {
  notFound: "staff.joinRequestGone",
  notPending: "staff.joinRequestGone",
  notAllowed: "staff.joinDecideNotAllowed",
  notBusiness: "staff.joinNotBusiness",
  returningLastAdmin: "staff.joinReturningLastAdmin",
  noMemberRole: "staff.joinNoMemberRole",
  staffAccount: "staff.joinStaffAccount",
};

type LinkAnswer = { code: string | null; error: JoinLinkRefusal | null };

/** The open link (react-query; shared with the bar's badge-free menu). */
function useJoinLink() {
  return useQuery({
    queryKey: JOIN_LINK_KEY,
    queryFn: async (): Promise<LinkAnswer> => {
      const res = await runIntentAction("staff.get_join_link", {});
      if (!res.ok) throw new Error(res.code);
      return res.data as LinkAnswer;
    },
  });
}

/** The waiting requests — also read by the members screen's banner. */
export function useJoinRequests() {
  const query = useQuery({
    queryKey: JOIN_REQUESTS_KEY,
    queryFn: async (): Promise<JoinRequest[]> => {
      const res = await runIntentAction("staff.list_join_requests", {});
      if (!res.ok) throw new Error(res.code);
      return (res.data as { requests: JoinRequest[] }).requests;
    },
  });
  return { ...query, requests: query.data ?? [] };
}

function LinkCard() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const { data, isLoading, isError } = useJoinLink();
  const [busy, setBusy] = useState(false);
  // In-flight guard that two fast taps cannot both pass (state updates later).
  const busyRef = useRef(false);
  const [failed, setFailed] = useState(false);
  const [refusal, setRefusal] = useState<MessageKey | null>(null);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [confirm, setConfirm] = useState<"new" | "cancel" | null>(null);

  const code = data?.code ?? null;
  const link = code && typeof window !== "undefined" ? orgJoinUrl(window.location.origin, code) : null;
  const notBusiness = data?.error === "notBusiness";

  async function write(intent: "staff.create_join_link" | "staff.revoke_join_link") {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailed(false);
    setRefusal(null);
    setCopied(null);
    let res: Awaited<ReturnType<typeof runIntentAction>>;
    try {
      res = await runIntentAction(intent, {});
    } catch {
      res = { ok: false, code: "failed" };
    } finally {
      busyRef.current = false;
    }
    // The cache first, even if the manager already left this section: the
    // database changed the link, and a reopened screen must not show the old one.
    const answer = res.ok ? (res.data as { code?: string | null; error: JoinLinkRefusal | null }) : null;
    if (answer && !answer.error) {
      queryClient.setQueryData<LinkAnswer>(JOIN_LINK_KEY, {
        code: intent === "staff.create_join_link" ? (answer.code ?? null) : null,
        error: null,
      });
    } else {
      void queryClient.invalidateQueries({ queryKey: JOIN_LINK_KEY });
    }
    if (!mounted.current) return;
    setBusy(false);
    setConfirm(null);
    if (!answer) {
      setFailed(true);
      return;
    }
    if (answer.error) {
      setRefusal(LINK_REFUSAL[answer.error]);
      return;
    }
    if (intent === "staff.revoke_join_link") setShowQr(false);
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

  const message = link ? t("staff.joinMessage").replace("{link}", link) : "";

  return (
    <div className="flex flex-col gap-sm rounded-md bg-card px-sm py-sm">
      <h2 className="type-heading text-ink">{t("staff.joinLinkTitle")}</h2>
      <p className="type-label text-muted">{t("staff.joinLinkBody")}</p>
      {failed ? <ErrorLine>{t("staff.joinFailed")}</ErrorLine> : null}
      {refusal ? <ErrorLine>{t(refusal)}</ErrorLine> : null}

      {isLoading ? (
        <span className={`h-11 w-full ${SKELETON}`} aria-hidden="true" />
      ) : isError ? (
        <p className="type-label text-muted">{t("staff.loadFailed")}</p>
      ) : notBusiness ? (
        <p className="type-label text-muted">{t("staff.joinNotBusiness")}</p>
      ) : link ? (
        <>
          <p dir="ltr" className="break-all rounded-md bg-hairline/50 px-sm py-xs type-label text-ink">
            {link}
          </p>
          <div className="flex gap-sm">
            <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer" className={PRIMARY}>
              {t("staff.joinWhatsapp")}
            </a>
            <button type="button" onClick={() => void copy()} className={SECONDARY}>
              {t(copied === "yes" ? "staff.joinCopied" : "staff.joinCopy")}
            </button>
          </div>
          {copied === "failed" ? <ErrorLine>{t("staff.joinCopyFailed")}</ErrorLine> : null}
          <button type="button" onClick={() => setShowQr((v) => !v)} aria-expanded={showQr} className={SECONDARY}>
            {t(showQr ? "staff.joinHideQr" : "staff.joinShowQr")}
          </button>
          {showQr ? (
            <div className="flex justify-center py-xs">
              <QrCode value={link} label={t("staff.joinQrLabel")} />
            </div>
          ) : null}

          {confirm ? (
            <div className="flex flex-col gap-xs rounded-md bg-hairline/50 px-sm py-xs">
              <p className="type-label text-ink">
                {t(confirm === "new" ? "staff.joinNewConfirm" : "staff.joinCancelConfirm")}
              </p>
              <div className="flex gap-sm">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void write(confirm === "new" ? "staff.create_join_link" : "staff.revoke_join_link")}
                  className={PRIMARY}
                >
                  {t(confirm === "new" ? "staff.joinNewYes" : "staff.joinCancelYes")}
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirm(null)} className={SECONDARY}>
                  {t("staff.joinKeep")}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex justify-between gap-sm">
              <button type="button" onClick={() => setConfirm("new")} className={QUIET}>
                {t("staff.joinNew")}
              </button>
              <button type="button" onClick={() => setConfirm("cancel")} className={QUIET}>
                {t("staff.joinCancel")}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="type-label text-muted">{t("staff.joinNoLink")}</p>
          <button type="button" disabled={busy} onClick={() => void write("staff.create_join_link")} className={PRIMARY}>
            {t(busy ? "staff.joinCreating" : "staff.joinCreate")}
          </button>
        </>
      )}
    </div>
  );
}

function RequestsList() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const { requests, isLoading, isError } = useJoinRequests();
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [failed, setFailed] = useState(false);
  const [refusal, setRefusal] = useState<MessageKey | null>(null);

  async function decide(id: string, decision: "approve" | "reject") {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyId(id);
    setFailed(false);
    setRefusal(null);
    let res: Awaited<ReturnType<typeof runIntentAction>>;
    try {
      res = await runIntentAction("staff.decide_join_request", { requestId: id, decision });
    } catch {
      res = { ok: false, code: "failed" };
    } finally {
      busyRef.current = false;
    }
    // The lists first (even if this section was left meanwhile): the request
    // list is stale either way, and the member list after an approval.
    void queryClient.invalidateQueries({ queryKey: JOIN_REQUESTS_KEY });
    void queryClient.invalidateQueries({ queryKey: STAFF_MEMBERS_KEY });
    if (!mounted.current) return;
    setBusyId(null);
    if (!res.ok) {
      setFailed(true);
      return;
    }
    const answer = res.data as { error: JoinDecisionRefusal | null };
    if (answer.error) setRefusal(DECISION_REFUSAL[answer.error]);
  }

  return (
    <div className="flex flex-col gap-sm">
      <h2 className="type-heading text-ink">
        {isLoading || isError ? t("staff.joinRequestsTitle") : `${t("staff.joinRequestsTitle")} (${requests.length})`}
      </h2>
      {failed ? <ErrorLine>{t("staff.joinFailed")}</ErrorLine> : null}
      {refusal ? <ErrorLine>{t(refusal)}</ErrorLine> : null}
      {isLoading ? (
        <span className={`h-16 w-full ${SKELETON}`} aria-hidden="true" />
      ) : isError ? (
        <p className="type-label text-muted">{t("staff.loadFailed")}</p>
      ) : requests.length === 0 ? (
        <p className="rounded-md bg-card px-sm py-sm type-label text-muted">{t("staff.joinRequestsEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-xs">
          {requests.map((r) => {
            const busy = busyId === r.id;
            return (
              <li key={r.id} className="flex flex-col gap-xs rounded-md bg-card px-sm py-sm">
                <span className="truncate type-heading text-ink">{r.displayName?.trim() || t("staff.joinNoName")}</span>
                {r.phone ? (
                  <a href={`tel:+${r.phone}`} dir="ltr" className="self-start type-label text-muted">
                    {formatIsraeliMobile(r.phone)}
                  </a>
                ) : null}
                {r.email ? (
                  <span dir="ltr" className="truncate type-label text-muted">
                    {r.email}
                  </span>
                ) : null}
                <div className="flex gap-sm pt-2xs">
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void decide(r.id, "approve")}
                    className={PRIMARY}
                  >
                    {t(busy ? "staff.joinWorking" : "staff.joinApprove")}
                  </button>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void decide(r.id, "reject")}
                    className={SECONDARY}
                  >
                    {t("staff.joinReject")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function JoinScreen() {
  const { t } = useI18n();
  return (
    <section className="flex flex-col gap-md">
      <StaffHeader title={t("staff.tabJoin")} />
      <LinkCard />
      <RequestsList />
    </section>
  );
}
