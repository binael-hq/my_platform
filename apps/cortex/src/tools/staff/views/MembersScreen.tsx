"use client";

/**
 * Staff — the MEMBERS section (the opening one). The member list plus ONE write:
 * an admin can switch a member between Member and Admin. Logic unchanged from the
 * old single screen; only the layout moved and the role names are translated.
 *
 * The read is the SHARED react-query cache (`useStaffMembers`, queryKey
 * ["staff","members"]) — the same entry the dashboard card reads. The role write is
 * OPTIMISTIC (flip in the cache, reconcile on success, revert on failure), mirroring
 * the tasks toggle. All calls go through the SERVER action (`runIntentAction`),
 * which builds ctx from the session, so no identity is sent from here.
 *
 * The role write itself is gated at the DB: `membership_roles`' triggers refuse a
 * non-admin's write and refuse demoting the org's last admin. This screen does NOT
 * pre-check either — it attempts the write and surfaces the DB's error.
 *
 * A member still flagged "no password yet" carries a chip and a "send login link
 * again" button (the server decides who; see login-link-core.ts).
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { runIntentAction } from "@/cortex/actions";
import { useI18n } from "@/i18n";
import { useStaffMembers, STAFF_MEMBERS_KEY } from "@/lib/query/useStaffMembers";
import { useStaffRoles } from "@/lib/query/useStaffRoles";
import type { Member } from "../logic";
import {
  ErrorLine,
  SKELETON,
  StaffHeader,
  memberName,
  useLoginLink,
  useMounted,
  usePendingLogins,
  PENDING_LOGINS_KEY,
  useRoleLabel,
  type WriteErrorCode,
} from "./shared";
import { contactLabel } from "@/lib/staff-email";
import { useJoinRequests } from "./JoinScreen";

export function MembersScreen({ onAdd, onJoin }: { onAdd: () => void; onJoin: () => void }) {
  const { t } = useI18n();
  const roleLabel = useRoleLabel();
  const queryClient = useQueryClient();
  const mounted = useMounted();
  const { members, isLoading, isError } = useStaffMembers();
  // Shared cache with the Roles section (same query key) — used here only to render
  // each member's role chips from the membership_roles edges. Read-only.
  const { roles: allRoles, memberRoles } = useStaffRoles();

  // membershipId -> the roles that membership holds (id + display name), so a row
  // can show real role chips instead of the binary Admin/Member label.
  const rolesByMembership = useMemo(() => {
    // Only roles BEYOND the built-in pair: an admin role and "Member" are already
    // shown by the Admin/Member pill on the row (never the same word twice).
    const extra = allRoles.filter((r) => !r.isAdmin && r.name !== "Member");
    const nameById = new Map(extra.map((r) => [r.id, r.name]));
    const m = new Map<string, { id: string; name: string }[]>();
    for (const mr of memberRoles) {
      const name = nameById.get(mr.roleId);
      if (name === undefined) continue;
      const list = m.get(mr.membershipId) ?? [];
      list.push({ id: mr.roleId, name });
      m.set(mr.membershipId, list);
    }
    return m;
  }, [allRoles, memberRoles]);

  // Set when a role write actually FAILS — a demote-last-admin or non-admin attempt
  // (both refused by the DB triggers) lands here. Never a silent no-op.
  const [writeError, setWriteError] = useState<WriteErrorCode | null>(null);

  // In-flight role changes, keyed by membershipId (mirrors tasks' per-row guard). A
  // second toggle for a member whose write is still running is ignored, and that
  // row's control is disabled, so a double-tap can't double-apply.
  const pendingRef = useRef<Set<string>>(new Set());
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());

  const pendingLogins = usePendingLogins();
  // Waiting join requests (#68): a banner that opens the join section.
  const { requests: joinRequests } = useJoinRequests();
  const loginLink = useLoginLink();

  // Patch one member in the shared cache by membershipId. Functional updater, so
  // concurrent in-flight writes compose instead of clobbering. `prev ?? []` because
  // the cache can momentarily be undefined.
  const patchMember = useCallback(
    (membershipId: string, patch: (m: Member) => Member) => {
      queryClient.setQueryData<Member[]>(STAFF_MEMBERS_KEY, (prev) =>
        (prev ?? []).map((m) => (m.membershipId === membershipId ? patch(m) : m)),
      );
    },
    [queryClient],
  );

  const setRole = useCallback(
    async (membershipId: string, targetRole: "admin" | "member") => {
      // 0. GUARD double-submit: ignore a toggle whose write is still in flight.
      if (pendingRef.current.has(membershipId)) return;
      const nextPending = new Set(pendingRef.current).add(membershipId);
      pendingRef.current = nextPending;
      setPending(nextPending);

      const nextIsAdmin = targetRole === "admin";
      // 1. OPTIMISTIC: flip isAdmin straight into the SHARED cache.
      setWriteError(null);
      patchMember(membershipId, (m) => ({ ...m, isAdmin: nextIsAdmin }));

      try {
        const res = await runIntentAction("staff.set_member_role", {
          membershipId,
          targetRole,
        });
        if (res.ok) {
          // 2. Reconcile to the server's AUTHORITATIVE isAdmin.
          const { membershipId: rid, isAdmin } = res.data as {
            membershipId: string;
            isAdmin: boolean;
          };
          patchMember(rid, (m) => ({ ...m, isAdmin }));
          // An admin never gets a login/reset link — re-ask who does.
          void queryClient.invalidateQueries({ queryKey: PENDING_LOGINS_KEY });
        } else {
          // 3. REVERT to the prior value and surface the error. A demote of the last
          //    admin, or a non-admin attempt, is refused by the DB and lands here.
          patchMember(membershipId, (m) => ({ ...m, isAdmin: !nextIsAdmin }));
          if (mounted.current) setWriteError(res.code);
        }
      } finally {
        const cleared = new Set(pendingRef.current);
        cleared.delete(membershipId);
        pendingRef.current = cleared;
        if (mounted.current) setPending(cleared);
      }
    },
    [patchMember, mounted, queryClient],
  );

  const chip = "rounded-pill bg-hairline px-xs py-2xs type-caption text-muted";

  return (
    <section className="flex flex-col gap-sm">
      <StaffHeader
        title={
          isLoading || isError
            ? t("staff.tabMembers")
            : `${t("staff.tabMembers")} (${members.length})`
        }
      />

      {joinRequests.length > 0 ? (
        <button
          type="button"
          onClick={onJoin}
          className="flex items-center justify-between gap-sm rounded-md bg-app-teal/15 px-sm py-xs text-start interactive"
        >
          <span className="type-label text-ink">
            {joinRequests.length === 1
              ? t("staff.joinPendingBannerOne")
              : t("staff.joinPendingBanner").replace("{count}", String(joinRequests.length))}
          </span>
          <span className="shrink-0 type-label text-app-teal">{t("staff.joinPendingOpen")}</span>
        </button>
      ) : null}

      {writeError ? <ErrorLine>{t("staff.roleChangeFailed")}</ErrorLine> : null}

      {isLoading ? (
        <ul className="flex flex-col divide-y divide-hairline" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="flex items-center justify-between gap-sm py-sm">
              <span className="flex min-w-0 flex-col gap-2xs">
                <span className={`h-4 w-32 ${SKELETON}`} />
                <span className={`h-3 w-40 ${SKELETON}`} />
              </span>
              <span className={`h-5 w-16 rounded-pill ${SKELETON}`} />
            </li>
          ))}
        </ul>
      ) : isError ? (
        <p className="type-label text-muted">{t("staff.loadFailed")}</p>
      ) : members.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-xs rounded-lg bg-card px-lg py-2xl text-center">
          <p className="type-heading text-ink">{t("staff.emptyTitle")}</p>
          <p className="max-w-[24ch] type-label text-muted">{t("staff.emptyHint")}</p>
          <button
            type="button"
            onClick={onAdd}
            className="mt-xs rounded-pill bg-app-teal px-md py-xs type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
          >
            {t("staff.addMember")}
          </button>
        </div>
      ) : (
        <ul className="flex flex-col gap-xs">
          {members.map((m) => {
            // This row has a role write in flight — disable its toggle so a second
            // tap can't double-apply. Other rows are unaffected.
            const rowPending = pending.has(m.membershipId);
            // Still flagged "no password yet" (created by this org's add) — the
            // server decides; we only show the button for those it listed.
            const noPasswordYet = pendingLogins.pending.has(m.userId);
            // A phone-only employee with a password (#48): the manager can send a
            // RESET link (they have no mailbox for "forgot password").
            const canReset = pendingLogins.reset.has(m.userId);
            const roles = rolesByMembership.get(m.membershipId) ?? [];
            return (
              <li key={m.membershipId} className="flex flex-col gap-xs rounded-md bg-card px-sm py-sm">
                <div className="flex items-start justify-between gap-sm">
                  <div className="flex min-w-0 flex-col gap-2xs">
                    <span className="truncate type-heading text-ink">{memberName(m)}</span>
                    <span className="truncate type-label text-muted" dir="ltr">
                      {contactLabel(m.email)}
                    </span>
                    {/* Extra role chips (custom roles) + the "no password yet" chip.
                      Admin/Member is shown once — by the pill on the right. */}
                    {roles.length > 0 || noPasswordYet ? (
                      <div className="flex flex-wrap gap-2xs pt-2xs">
                        {roles.map((r) => (
                          <span key={r.id} className={chip}>
                            {roleLabel(r.name)}
                          </span>
                        ))}
                        {noPasswordYet ? (
                          <span className="rounded-pill bg-warning/15 px-xs py-2xs type-caption text-warning">
                            {t("staff.loginLinkPending")}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    {noPasswordYet ? (
                      <button
                        type="button"
                        onClick={() => loginLink.issue(m.userId, m.membershipId, memberName(m))}
                        disabled={loginLink.busy}
                        className="self-start pt-2xs type-label text-app-teal underline-offset-4 hover:underline interactive"
                      >
                        {t("staff.loginLinkResend")}
                      </button>
                    ) : canReset ? (
                      <button
                        type="button"
                        onClick={() => loginLink.issue(m.userId, m.membershipId, memberName(m))}
                        disabled={loginLink.busy}
                        className="self-start pt-2xs type-label text-app-teal underline-offset-4 hover:underline interactive"
                      >
                        {t("staff.resetLinkSend")}
                      </button>
                    ) : null}
                  </div>
                  {/* The role pill IS the toggle — a single tap flips Member↔Admin (no
                    confirm; it's reversible). aria-label names the ACTION; the label
                    shows the current role. */}
                  <button
                    type="button"
                    onClick={() => setRole(m.membershipId, m.isAdmin ? "member" : "admin")}
                    disabled={rowPending}
                    aria-label={m.isAdmin ? t("staff.makeMember") : t("staff.makeAdmin")}
                    className={`shrink-0 rounded-pill px-sm py-2xs type-caption interactive motion-safe:active:scale-[0.97] ${
                      m.isAdmin ? "bg-app-teal/15 text-app-teal" : "bg-hairline text-muted"
                    }`}
                  >
                    {m.isAdmin ? t("staff.roleAdmin") : t("staff.roleMember")}
                  </button>
                </div>
                {loginLink.renderPanel(m.membershipId)}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
