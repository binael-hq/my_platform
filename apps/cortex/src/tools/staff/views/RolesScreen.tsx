"use client";

/**
 * Staff — the ROLES section (`?view=roles`). Read-only, unchanged from the old
 * single screen except that the two built-in roles show their translated names
 * (see `useRoleLabel`). Every role with its holder + permission counts; admin
 * roles carry a lock badge and "all permissions"; others expand to their
 * permission keys grouped by the owning tool's category.
 */
import { useCallback, useMemo, useState } from "react";
import type { ToolCategory } from "@platform/cortex-core";
import { useI18n } from "@/i18n";
import { ChevronDownIcon, LockIcon } from "@/components/icons";
import { useRegisteredApps } from "@/cortex/apps";
import { useStaffRoles } from "@/lib/query/useStaffRoles";
import type { RoleWithPermissions } from "../logic";
import { SKELETON, StaffHeader, useRoleLabel } from "./shared";

/** Category group order for a role's permission keys — the ToolCategory order, then
 * the "platform" fallback last. Deterministic so a role's groups never reshuffle. */
const CATEGORY_ORDER: readonly ToolCategory[] = [
  "people",
  "productivity",
  "finance",
  "operations",
  "personal",
];

/** A permission key's group: derive the tool id (the part before the dot) and read
 * THAT tool's manifest category; a key whose prefix matches no registered tool
 * (e.g. "members.manage") falls back to the "platform" group. */
function useCategoryOfKey(): (key: string) => ToolCategory | "platform" {
  const apps = useRegisteredApps();
  const categoryById = useMemo(() => {
    const m = new Map<string, ToolCategory>();
    for (const a of apps) m.set(a.id, a.category);
    return m;
  }, [apps]);
  return useCallback(
    (key: string): ToolCategory | "platform" => {
      const toolId = key.split(".")[0] ?? "";
      return categoryById.get(toolId) ?? "platform";
    },
    [categoryById],
  );
}

/** The expanded body of a non-admin role: its permission keys grouped by the
 * owning tool's category (platform keys last), read-only. */
function RolePermissionGroups({
  keys,
  categoryOf,
}: {
  keys: string[];
  categoryOf: (key: string) => ToolCategory | "platform";
}) {
  const { t } = useI18n();
  // Bucket keys by category, then render buckets in the fixed order.
  const grouped = useMemo(() => {
    const m = new Map<ToolCategory | "platform", string[]>();
    for (const k of keys) {
      const c = categoryOf(k);
      const list = m.get(c) ?? [];
      list.push(k);
      m.set(c, list);
    }
    return m;
  }, [keys, categoryOf]);

  const order: (ToolCategory | "platform")[] = [...CATEGORY_ORDER, "platform"];

  return (
    <div className="flex flex-col gap-sm pt-xs">
      {order.map((group) => {
        const groupKeys = grouped.get(group);
        if (!groupKeys || groupKeys.length === 0) return null;
        const label =
          group === "platform" ? t("staff.permGroupPlatform") : t(`categories.${group}`);
        return (
          <div key={group} className="flex flex-col gap-2xs">
            <span className="type-caption text-muted">{label}</span>
            <div className="flex flex-wrap gap-2xs">
              {groupKeys.map((k) => (
                <span
                  key={k}
                  dir="ltr"
                  className="rounded-md bg-screen px-xs py-2xs type-caption text-ink"
                >
                  {k}
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The read-only Roles section (its own tab): every role with its
 * holder + permission counts; admin roles carry a lock badge and "all permissions";
 * non-admin roles expand to their permission keys grouped by tool category. */
export function RolesScreen() {
  const { t } = useI18n();
  const roleLabel = useRoleLabel();
  const { roles, memberRoles, isLoading, isError } = useStaffRoles();
  const categoryOf = useCategoryOfKey();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  // Holder count per role, from the membership_roles edges.
  const holdersByRole = useMemo(() => {
    const m = new Map<string, number>();
    for (const mr of memberRoles) m.set(mr.roleId, (m.get(mr.roleId) ?? 0) + 1);
    return m;
  }, [memberRoles]);

  // Admin roles first, then alphabetical — a stable, readable order.
  const orderedRoles = useMemo(
    () =>
      [...roles].sort(
        (a, b) => Number(b.isAdmin) - Number(a.isAdmin) || a.name.localeCompare(b.name),
      ),
    [roles],
  );

  const toggle = useCallback((roleId: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(roleId)) next.delete(roleId);
      else next.add(roleId);
      return next;
    });
  }, []);

  const countsLine = (role: RoleWithPermissions): string => {
    const holders = t("staff.roleHolders").replace(
      "{count}",
      String(holdersByRole.get(role.id) ?? 0),
    );
    const perms = role.isAdmin
      ? t("staff.allPermissions")
      : t("staff.rolePermissions").replace("{count}", String(role.permissionKeys.length));
    return `${holders} · ${perms}`;
  };

  return (
    <section className="flex flex-col gap-xs">
      <StaffHeader title={t("staff.rolesTitle")} />
      <p className="type-label text-muted">{t("staff.rolesHint")}</p>

      {isLoading ? (
        <ul className="flex flex-col divide-y divide-hairline" aria-hidden="true">
          {[0, 1].map((i) => (
            <li key={i} className="flex items-center justify-between gap-sm py-sm">
              <span className={`h-4 w-28 ${SKELETON}`} />
              <span className={`h-3 w-24 ${SKELETON}`} />
            </li>
          ))}
        </ul>
      ) : isError ? (
        <p className="type-label text-muted">{t("staff.rolesLoadFailed")}</p>
      ) : orderedRoles.length === 0 ? (
        <p className="type-label text-muted">{t("staff.rolesEmpty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {orderedRoles.map((role) => {
            const isOpen = expanded.has(role.id);
            const rowInner = (
              <>
                <span className="flex min-w-0 items-center gap-xs">
                  {role.isAdmin ? (
                    <LockIcon
                      width={16}
                      height={16}
                      aria-label={t("staff.roleAdminBadge")}
                      className="shrink-0 text-app-teal"
                    />
                  ) : null}
                  <span className="truncate type-heading text-ink">{roleLabel(role.name)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-xs">
                  <span className="type-caption text-muted">{countsLine(role)}</span>
                  {role.isAdmin ? null : (
                    <ChevronDownIcon
                      width={18}
                      height={18}
                      aria-hidden
                      className="text-muted motion-safe:transition-transform"
                      style={{
                        transform: isOpen ? "rotate(180deg)" : undefined,
                      }}
                    />
                  )}
                </span>
              </>
            );

            return (
              <li key={role.id} className="py-sm">
                {role.isAdmin ? (
                  // Admin roles are not expandable — they hold everything; there is
                  // no key list to show.
                  <div className="flex items-center justify-between gap-sm">{rowInner}</div>
                ) : (
                  <button
                    type="button"
                    onClick={() => toggle(role.id)}
                    aria-expanded={isOpen}
                    aria-label={isOpen ? t("staff.rolePermsCollapse") : t("staff.rolePermsExpand")}
                    className="flex w-full items-center justify-between gap-sm text-start interactive"
                  >
                    {rowInner}
                  </button>
                )}

                {!role.isAdmin && isOpen ? (
                  role.permissionKeys.length > 0 ? (
                    <RolePermissionGroups keys={role.permissionKeys} categoryOf={categoryOf} />
                  ) : (
                    <p className="pt-xs type-caption text-muted">
                      {t("staff.rolePermissions").replace("{count}", "0")}
                    </p>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
