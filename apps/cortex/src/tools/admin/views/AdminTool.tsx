"use client";

/**
 * "ניהול מערכת" — the platform admin TOOL (ARCHITECTURE.md #46, #54). A SYSTEM
 * tool: not in the registry, the catalog ("+") or app_instances — it cannot be
 * installed. Only platform owners see its chip / profile row, and the page above
 * 404s everyone else (the real boundary; the chip is decoration).
 *
 * Two sections over data the server already loaded (no client fetch), switched
 * from the shared floating bar (blue): ☰ ("רענון הנתונים" re-runs the server
 * read) · משתמשים · עסקים · 🔍.
 *   - Users: email, name, registered, last sign-in, businesses + roles; a
 *     "send login link" button for an account that has not chosen a password yet.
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
import type { AdminOrg, AdminUser, PlatformLoginLink } from "@/lib/platform-admin-core";
import { issuePlatformLoginLinkAction } from "../actions";
import { contactLabel, fallbackName } from "@/lib/staff-email";

type Tab = "users" | "orgs";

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
        <span className="type-heading text-ink">{name}</span>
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

export function AdminTool({ users, orgs }: { users: AdminUser[]; orgs: AdminOrg[] }) {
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

  return (
    <>
      <AdminHeader title={t("platformAdmin.title")} />

      <div className="flex flex-col gap-sm pt-md" aria-busy={refreshing}>
        <p className="type-label text-muted">
          {tab === "users"
            ? t("platformAdmin.tabUsers").replace("{count}", String(users.length))
            : t("platformAdmin.tabOrgs").replace("{count}", String(orgs.length))}
        </p>

        {tab === "users" ? (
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
