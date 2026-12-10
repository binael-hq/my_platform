"use client";

/**
 * "ניהול מערכת" — the platform admin TOOL (ARCHITECTURE.md #46, #54). A SYSTEM
 * tool: not in the registry, the catalog ("+") or app_instances — it cannot be
 * installed. Only platform owners see its chip / profile row, and the page above
 * 404s everyone else (the real boundary; the chip is decoration).
 *
 * Views over data the server already loaded (no client fetch), switched from the
 * shared floating bar (blue): ☰ (סקירה · יומן פעילות · רענון הנתונים — the last
 * re-runs the server read) · משתמשים · עסקים · 🔍. While ☰'s view is open no
 * segment is lit; a segment tap goes back to that list (ARCHITECTURE.md #55).
 *   - Overview: counts (users, businesses, new in 7 / 30 days, signed in in 7
 *     days, blocked, waiting for deletion) and who is waiting for deletion (#56).
 *   - Activity log: what platform admins did (login links, block, unblock).
 *   - Users: email, name, registered, last sign-in, businesses + roles; a
 *     "send login link" button for an account that has not chosen a password yet;
 *     block / unblock (never shown for a platform admin or yourself).
 *   - Businesses: every active organization with its members and their roles.
 * The search filters the active section (name / email / business name). The
 * counts sit at the top of the list (the bar stays narrow enough for a phone).
 *
 * The link panel is the staff tool's (WhatsApp + copy), reusing its strings.
 */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronIcon } from "@/components/icons";
import {
  BarDivider,
  BarMenu,
  BarSearch,
  BarSegments,
  FloatingBar,
} from "@/components/floating-bar/FloatingBar";
import { useI18n, type MessageKey } from "@/i18n";
import type {
  AdminActivity,
  AdminOrg,
  AdminUser,
  PlatformLoginLink,
  PlatformStats,
} from "@/lib/platform-admin-core";
import { issuePlatformLoginLinkAction, setUserBlockedAction } from "../actions";
import { contactLabel, fallbackName } from "@/lib/staff-email";

/** The two bar segments, plus the two views opened from ☰. */
type Tab = "users" | "orgs" | "stats" | "activity";

/** The two built-in role names are shown translated; any custom name as written. */
function useRoleLabel() {
  const { t } = useI18n();
  return (name: string): string =>
    name === "Admin"
      ? t("platformAdmin.roleAdmin")
      : name === "Member"
        ? t("platformAdmin.roleMember")
        : name;
}

/** What a search may match for an account's email: the address, and for an
 * internal address (#48) the phone as shown and without dashes. */
function searchable(email: string): string[] {
  const shown = contactLabel(email);
  return shown === email ? [email] : [shown, shown.replace(/-/g, "")];
}

function nameOf(u: { displayName: string | null; email: string }): string {
  return u.displayName || fallbackName(u.email);
}

function matches(query: string, ...fields: Array<string | null | undefined>): boolean {
  if (!query) return true;
  return fields.some((f) => (f ?? "").toLocaleLowerCase().includes(query));
}

function RolePills({ roles, isAdmin }: { roles: string[]; isAdmin: boolean }) {
  const roleLabel = useRoleLabel();
  if (roles.length === 0) return null;
  return (
    <>
      {roles.map((r) => (
        <span
          key={r}
          className={`rounded-pill px-sm py-2xs type-caption ${
            isAdmin && r === "Admin" ? "bg-accent/15 text-accent" : "bg-hairline text-muted"
          }`}
        >
          {roleLabel(r)}
        </span>
      ))}
    </>
  );
}

function LinkPanel({
  name,
  result,
  onClose,
}: {
  name: string;
  result: PlatformLoginLink;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const message = t("staff.loginLinkMessage")
    .replace("{name}", name)
    .replace("{org}", result.orgName)
    .replace("{link}", result.link);
  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(message)}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(result.link);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };

  return (
    <div className="flex flex-col gap-xs rounded-md bg-screen px-sm py-sm">
      <p className="type-label text-muted">
        {t("staff.loginLinkHint").replace("{minutes}", String(result.expiresInMinutes))}
      </p>
      <p className="break-all type-caption text-muted" dir="ltr">
        {result.link}
      </p>
      <div className="flex flex-wrap gap-xs">
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-md bg-accent px-sm py-xs type-label text-on-fill interactive motion-safe:active:scale-[0.97]"
        >
          {t("staff.loginLinkWhatsApp")}
        </a>
        <button
          type="button"
          onClick={copyLink}
          className="rounded-md bg-accent/15 px-sm py-xs type-label text-accent interactive motion-safe:active:scale-[0.97]"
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

function UserCard({ user, formatDate }: { user: AdminUser; formatDate: (iso: string) => string }) {
  const { t } = useI18n();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "busy" }
    | { kind: "link"; result: PlatformLoginLink }
    | { kind: "error"; key: MessageKey }
  >({ kind: "idle" });
  const name = nameOf(user);

  const sendLink = async () => {
    setState({ kind: "busy" });
    try {
      const res = await issuePlatformLoginLinkAction(user.id);
      if (res.ok) setState({ kind: "link", result: res.data });
      else
        setState({
          kind: "error",
          key:
            res.error === "loginLinkNotEligible"
              ? "platformAdmin.linkNotEligible"
              : "platformAdmin.linkFailed",
        });
    } catch {
      setState({ kind: "error", key: "platformAdmin.linkFailed" });
    }
  };

  return (
    <li className="flex flex-col gap-xs rounded-md bg-card px-sm py-sm">
      <div className="flex flex-col gap-2xs">
        <div className="flex flex-wrap items-center gap-xs">
          <span className="type-heading text-ink">{name}</span>
          {user.blocked ? (
            <span className="rounded-pill bg-danger/15 px-sm py-2xs type-caption text-danger">
              {t("platformAdmin.blockedBadge")}
            </span>
          ) : null}
          {user.deletionRequestedAt ? (
            <span className="rounded-pill bg-warning/15 px-sm py-2xs type-caption text-warning">
              {t("platformAdmin.pendingDeletionBadge")}
            </span>
          ) : null}
          {user.isPlatformAdmin ? (
            <span className="rounded-pill bg-app-blue/15 px-sm py-2xs type-caption text-app-blue">
              {t("platformAdmin.platformAdminBadge")}
            </span>
          ) : null}
        </div>
        <span className="break-all type-label text-muted" dir="ltr">
          {contactLabel(user.email)}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-sm gap-y-2xs type-caption">
        <dt className="text-muted">{t("platformAdmin.registered")}</dt>
        <dd className="text-ink">{formatDate(user.createdAt)}</dd>
        <dt className="text-muted">{t("platformAdmin.lastSignIn")}</dt>
        <dd className="text-ink">
          {user.lastSignInAt ? formatDate(user.lastSignInAt) : t("platformAdmin.never")}
        </dd>
      </dl>
      {user.memberships.length > 0 ? (
        <ul className="flex flex-col gap-2xs">
          {user.memberships.map((m) => (
            <li key={m.orgId} className="flex flex-wrap items-center gap-xs">
              <span className="type-label text-ink">{m.orgName}</span>
              {m.parentName ? (
                <span className="type-caption text-muted">
                  {t("platformAdmin.under").replace("{name}", m.parentName)}
                </span>
              ) : null}
              <RolePills roles={m.roles} isAdmin={m.isAdmin} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="type-caption text-muted">{t("platformAdmin.noOrgs")}</p>
      )}

      {user.canBlock ? <BlockControl user={user} name={name} /> : null}

      {user.canSendLink ? (
        state.kind === "link" ? (
          <LinkPanel name={name} result={state.result} onClose={() => setState({ kind: "idle" })} />
        ) : (
          <div className="flex flex-col gap-2xs">
            <span className="type-caption text-muted">{t("platformAdmin.noPasswordYet")}</span>
            <button
              type="button"
              onClick={sendLink}
              disabled={state.kind === "busy"}
              className="self-start rounded-md bg-accent/15 px-sm py-xs type-label text-accent interactive disabled:opacity-60 motion-safe:active:scale-[0.97]"
            >
              {state.kind === "busy" ? t("staff.loginLinkCreating") : t("platformAdmin.sendLink")}
            </button>
            {state.kind === "error" ? (
              <p role="alert" className="type-label text-danger">
                {t(state.key)}
              </p>
            ) : null}
          </div>
        )
      ) : null}
    </li>
  );
}

/** Block / unblock, behind a confirm. On success the action revalidates the page, so
 * the badge, the button and the stats all come from the server again. */
function BlockControl({ user, name }: { user: AdminUser; name: string }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const next = !user.blocked;

  const run = async () => {
    const ask = next ? t("platformAdmin.blockConfirm") : t("platformAdmin.unblockConfirm");
    if (!window.confirm(ask.replace("{name}", name))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await setUserBlockedAction(user.id, next);
      // On success the action's response already carries the re-read page.
      if (!res.ok) {
        setError(
          res.error === "cannotBlockSelf"
            ? "platformAdmin.cannotBlockSelf"
            : res.error === "cannotBlockAdmin"
              ? "platformAdmin.cannotBlockAdmin"
              : "platformAdmin.blockFailed",
        );
      }
    } catch {
      setError("platformAdmin.blockFailed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2xs">
      <button
        type="button"
        onClick={run}
        disabled={busy}
        className={`self-start rounded-md px-sm py-xs type-label interactive motion-safe:active:scale-[0.97] ${
          next ? "bg-danger/15 text-danger" : "bg-hairline text-ink"
        }`}
      >
        {next ? t("platformAdmin.block") : t("platformAdmin.unblock")}
      </button>
      {error ? (
        <p role="alert" className="type-label text-danger">
          {t(error)}
        </p>
      ) : null}
    </div>
  );
}

function StatsView({
  stats,
  pending,
  formatDate,
}: {
  stats: PlatformStats;
  /** Users with a pending deletion request, oldest request first. */
  pending: AdminUser[];
  formatDate: (iso: string) => string;
}) {
  const { t } = useI18n();
  const cells: Array<{ key: string; label: string; value: number }> = [
    { key: "users", label: t("platformAdmin.statUsers"), value: stats.users },
    { key: "orgs", label: t("platformAdmin.statOrgs"), value: stats.orgs },
    { key: "usersWeek", label: `${t("platformAdmin.statUsers")} · ${t("platformAdmin.statWeek")}`, value: stats.usersWeek },
    { key: "orgsWeek", label: `${t("platformAdmin.statOrgs")} · ${t("platformAdmin.statWeek")}`, value: stats.orgsWeek },
    { key: "usersMonth", label: `${t("platformAdmin.statUsers")} · ${t("platformAdmin.statMonth")}`, value: stats.usersMonth },
    { key: "orgsMonth", label: `${t("platformAdmin.statOrgs")} · ${t("platformAdmin.statMonth")}`, value: stats.orgsMonth },
    { key: "active", label: t("platformAdmin.statActive"), value: stats.activeWeek },
    { key: "blocked", label: t("platformAdmin.statBlocked"), value: stats.blocked },
    { key: "pendingDeletion", label: t("platformAdmin.statPendingDeletion"), value: stats.pendingDeletion },
  ];
  return (
    <div className="flex flex-col gap-sm">
      <dl className="grid grid-cols-2 gap-xs">
        {cells.map((c) => (
          <div key={c.key} className="flex flex-col gap-2xs rounded-md bg-card px-sm py-sm">
            <dt className="type-caption text-muted">{c.label}</dt>
            <dd className="type-title text-ink" data-stat={c.key}>
              {c.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="type-caption text-muted">{t("platformAdmin.statsNote")}</p>
      {pending.length > 0 ? (
        <section className="flex flex-col gap-xs pt-sm" aria-label={t("platformAdmin.pendingTitle")}>
          <h2 className="type-heading text-ink">{t("platformAdmin.pendingTitle")}</h2>
          <ul className="flex flex-col gap-xs">
            {pending.map((u) => (
              <li key={u.id} className="flex flex-col gap-2xs rounded-md bg-card px-sm py-sm">
                <span className="type-label text-ink">{nameOf(u)}</span>
                <span className="break-all type-caption text-muted" dir="ltr">
                  {contactLabel(u.email)}
                </span>
                <span className="type-caption text-muted">
                  {t("platformAdmin.pendingSince").replace("{date}", formatDate(u.deletionRequestedAt!))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

const ACTION_LABEL: Record<string, MessageKey> = {
  issue_login_link: "platformAdmin.actIssueLoginLink",
  block_user: "platformAdmin.actBlockUser",
  unblock_user: "platformAdmin.actUnblockUser",
};

function ActivityView({
  rows,
  formatDate,
}: {
  rows: AdminActivity[];
  formatDate: (iso: string) => string;
}) {
  const { t } = useI18n();
  if (rows.length === 0) {
    return <p className="py-lg text-center type-label text-muted">{t("platformAdmin.activityEmpty")}</p>;
  }
  return (
    <ul className="flex flex-col gap-xs">
      {rows.map((r) => {
        const key = ACTION_LABEL[r.action];
        return (
          <li key={r.id} className="flex flex-col gap-2xs rounded-md bg-card px-sm py-sm">
            <div className="flex flex-wrap items-center gap-xs">
              <span className="type-label text-ink">{key ? t(key) : r.action}</span>
              {r.failed ? (
                <span className="rounded-pill bg-hairline px-sm py-2xs type-caption text-muted">
                  {t("platformAdmin.actFailed")}
                </span>
              ) : null}
              <span className="type-caption text-muted">{formatDate(r.at)}</span>
            </div>
            {r.targetEmail ? (
              <span className="break-all type-caption text-ink" dir="ltr">
                {contactLabel(r.targetEmail)}
              </span>
            ) : null}
            <span className="break-all type-caption text-muted">
              {t("platformAdmin.actBy").replace("{email}", contactLabel(r.actorEmail))}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function OrgCard({ org, formatDate }: { org: AdminOrg; formatDate: (iso: string) => string }) {
  const { t } = useI18n();
  return (
    <li className="flex flex-col gap-xs rounded-md bg-card px-sm py-sm">
      <div className="flex flex-col gap-2xs">
        <span className="type-heading text-ink">{org.name}</span>
        <span className="type-caption text-muted">
          {org.parentName ? `${t("platformAdmin.under").replace("{name}", org.parentName)} · ` : ""}
          {t("platformAdmin.created").replace("{date}", formatDate(org.createdAt))} ·{" "}
          {t("platformAdmin.memberCount").replace("{count}", String(org.members.length))}
        </span>
      </div>
      {org.members.length > 0 ? (
        <ul className="flex flex-col gap-xs">
          {org.members.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center gap-xs">
              <span className="type-label text-ink">{nameOf(m)}</span>
              <span className="break-all type-caption text-muted" dir="ltr">
                {contactLabel(m.email)}
              </span>
              <RolePills roles={m.roles} isAdmin={m.isAdmin} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="type-caption text-muted">{t("platformAdmin.noMembers")}</p>
      )}
    </li>
  );
}

/** Back (leaves the tool) + title — the tools' header. */
function AdminHeader({ title }: { title: string }) {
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
      <h1 className="min-w-0 flex-1 truncate type-title text-ink">{title}</h1>
    </div>
  );
}

export function AdminTool({
  users,
  orgs,
  stats,
  activity,
}: {
  users: AdminUser[];
  orgs: AdminOrg[];
  stats: PlatformStats;
  activity: AdminActivity[];
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [tab, setTab] = useState<Tab>("users");
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();

  const formatDate = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale === "he" ? "he-IL" : "en-GB", {
      dateStyle: "short",
      timeStyle: "short",
      // Fixed zone: the server render (UTC on Vercel) and the browser must print
      // the same text, or React reports a hydration mismatch.
      timeZone: "Asia/Jerusalem",
    });
    return (iso: string) => fmt.format(new Date(iso));
  }, [locale]);

  const shownUsers = useMemo(
    () =>
      users.filter((u) =>
        matches(query, ...searchable(u.email), u.displayName, ...u.memberships.map((m) => m.orgName)),
      ),
    [users, query],
  );
  const shownOrgs = useMemo(
    () =>
      orgs.filter((o) =>
        matches(
          query,
          o.name,
          o.parentName,
          ...o.members.flatMap((m) => [...searchable(m.email), m.displayName]),
        ),
      ),
    [orgs, query],
  );
  const pendingDeletion = useMemo(
    () =>
      users
        .filter((u) => u.deletionRequestedAt)
        .sort((a, b) => a.deletionRequestedAt!.localeCompare(b.deletionRequestedAt!)),
    [users],
  );
  const shownActivity = useMemo(
    () =>
      activity.filter((r) =>
        matches(query, ...searchable(r.actorEmail), ...(r.targetEmail ? searchable(r.targetEmail) : [])),
      ),
    [activity, query],
  );

  return (
    <>
      <AdminHeader title={t("platformAdmin.title")} />

      <div className="flex flex-col gap-sm pt-md" aria-busy={refreshing}>
        <p className="type-label text-muted">
          {tab === "users"
            ? t("platformAdmin.tabUsers").replace("{count}", String(users.length))
            : tab === "orgs"
              ? t("platformAdmin.tabOrgs").replace("{count}", String(orgs.length))
              : tab === "stats"
                ? t("platformAdmin.statsTitle")
                : t("platformAdmin.activityTitle").replace("{count}", String(activity.length))}
        </p>

        {tab === "stats" ? (
          <StatsView stats={stats} pending={pendingDeletion} formatDate={formatDate} />
        ) : tab === "activity" ? (
          <ActivityView rows={shownActivity} formatDate={formatDate} />
        ) : tab === "users" ? (
          shownUsers.length > 0 ? (
            <ul className="flex flex-col gap-xs">
              {shownUsers.map((u) => (
                <UserCard key={u.id} user={u} formatDate={formatDate} />
              ))}
            </ul>
          ) : (
            <p className="py-lg text-center type-label text-muted">{t("platformAdmin.noResults")}</p>
          )
        ) : shownOrgs.length > 0 ? (
          <ul className="flex flex-col gap-xs">
            {shownOrgs.map((o) => (
              <OrgCard key={o.id} org={o} formatDate={formatDate} />
            ))}
          </ul>
        ) : (
          <p className="py-lg text-center type-label text-muted">{t("platformAdmin.noResults")}</p>
        )}
      </div>

      <FloatingBar label={t("platformAdmin.barLabel")}>
        <BarMenu
          label={t("platformAdmin.menu")}
          accent="blue"
          items={[
            { key: "stats", label: t("platformAdmin.menuStats"), onSelect: () => setTab("stats") },
            {
              key: "activity",
              label: t("platformAdmin.menuActivity"),
              onSelect: () => setTab("activity"),
            },
            {
              key: "refresh",
              label: t("platformAdmin.refresh"),
              // Re-runs the server page (the owner check + the read) in place.
              onSelect: () => startRefresh(() => router.refresh()),
            },
          ]}
        />
        <BarDivider />
        <BarSegments
          accent="blue"
          segments={[
            { key: "users", label: t("platformAdmin.segUsers") },
            { key: "orgs", label: t("platformAdmin.segOrgs") },
          ]}
          active={tab}
          onChange={setTab}
        />
        <BarSearch
          value={search}
          onChange={setSearch}
          label={t("platformAdmin.search")}
          placeholder={t("platformAdmin.searchShort")}
          closeLabel={t("platformAdmin.closeSearch")}
        />
      </FloatingBar>
    </>
  );
}
