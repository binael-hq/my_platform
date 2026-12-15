/**
 * Staff — internal business logic (Standard §2 `logic.ts`). Reads the member list;
 * WRITES two things — a member's role (Member↔Admin) on `membership_roles`, and a
 * NEW member added to the org (a fresh auth user joined as a plain member).
 *
 * Unlike inventory/tasks, staff has NO table of its own: it reads the EXISTING
 * platform tables (memberships / roles / users) through `listOrgMembersWithContacts`
 * (`lib/org-members.ts`), which runs as the current user so RLS returns only the
 * caller's org and only co-members' profiles. The list is ADMIN-ONLY: the handler
 * refuses a non-admin, and the emails come from an RPC the DB answers only for the
 * org's admin (ARCHITECTURE.md #60). The role write is a single ATOMIC RPC
 * — `public.set_member_role` (20260717000008) — which does the add-role + remove-role
 * in one transaction (a rejected demote rolls the add back too, so no orphan role
 * row), resolving the org's Admin/Member roles server-side. Its `membership_roles`
 * triggers (no_escalation, keep_org_admin) enforce "only an admin may change roles"
 * and "the org's last admin can't be demoted" — this code does NOT re-check either;
 * it calls the RPC and lets the DB raise, then the data-layer maps it to a stable code.
 *
 * The add-member write goes through `@platform/auth`'s `addMemberToOrg`, which takes
 * BOTH clients: the per-user RLS client (`getRls` — runs the `members.manage` gate and
 * the role-assignment write, which the DB re-decides against the real actor) and the
 * `service` client (creates the auth user + profile + membership, which have no INSERT
 * policy for `authenticated`). The org is ALWAYS `ctx.orgId`, never from the caller.
 *
 * WHY THIS LOGIC TAKES `getRls` (+ `service`), NOT THE `CortexDb`
 * --------------------------------------------------------------
 * `listOrgMembersWithContacts`/`addMemberToOrg` need a real Supabase client (multi-table
 * joins and admin writes the deliberately tiny `CortexDb` surface doesn't express),
 * and `CortexDb` cannot hand one over: `@platform/cortex-core` is framework-agnostic
 * and must not depend on `@supabase/*` (see the header of `packages/cortex-core/src/db.ts`).
 * So rather than leak a SupabaseClient type into the core, this factory takes the SAME
 * per-user RLS-client factory the data-layer already builds (`getRls` in
 * `server-runtime.ts`) plus the `service` client. `getRls` is the RLS client for the
 * read and the gated role write; `service` is used ONLY for the privileged user/
 * profile/membership inserts inside `addMemberToOrg`.
 */
import type { SupabaseClient } from "@platform/db";
import { addMemberToOrg } from "@platform/auth";
import { ADMIN_ONLY_DENIED, listOrgMembersWithContacts } from "@/lib/org-members";
import type { Ctx } from "@platform/cortex-core";
import { satisfyPasswordPolicy } from "@/lib/password-rules";
import { normalizeIsraeliMobile } from "@/lib/israeli-phone";
import { fallbackName, internalStaffEmail, isInternalStaffEmail } from "@/lib/staff-email";
import type { StaffLoginLink } from "./login-link-core";
import type { StaffLoginLinkOps } from "./login-link-logic";
import {
  createJoinLink,
  decideJoinRequest,
  getJoinLink,
  listJoinRequests,
  revokeJoinLink,
  type JoinDb,
  type JoinDecisionRefusal,
  type JoinLinkRefusal,
  type JoinRequest,
} from "./join-requests-core";

/**
 * The temp password for a newly-added member — same policy as the web add-member
 * flow: a known dev password so the demo can log in at once, and a random,
 * never-disclosed one in production.
 *
 * NB: the web blueprint (a `server-only` module) uses node:crypto's `randomBytes`.
 * THIS module is client-bundled (runtime.ts registers staff on the client to LIST
 * it), so a node:crypto import would break the client build. We use the Web Crypto
 * global instead — available identically in Node 18+ and the browser — to mint the
 * same 24-byte base64url secret. This path only ever RUNS server-side (add_member is
 * server-only); the global just keeps the bundle clean.
 */
// Meets the project's password policy (≥8, upper, lower, digit) — the old
// "123456" is now refused by Supabase. Dev only (NODE_ENV !== "production").
const DEV_TEMP_PASSWORD = "Temp1234";
function newUserPassword(): string {
  if (process.env.NODE_ENV !== "production") return DEV_TEMP_PASSWORD;
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  // base64url: base64 with +/ → -_ and no padding.
  // satisfyPasswordPolicy: guarantee every character class the policy requires.
  return satisfyPasswordPolicy(
    btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  );
}

/** One org member as returned to the AI/views. `OrgMember.roles` is flattened to a
 * single `isAdmin` boolean — the staff list only needs the badge, not the roles. */
export interface Member {
  membershipId: string;
  userId: string;
  email: string;
  displayName: string | null;
  isAdmin: boolean;
  joinedAt: string;
}

/** list_members takes no input — the org comes from ctx, not the caller. */
export interface ListMembersInput {}

/** One role in the org, with its permission keys flattened. READ-ONLY surface for
 * the staff roles section — the write paths (create/assign) are a later phase. */
export interface RoleWithPermissions {
  id: string;
  name: string;
  /** An admin role holds every permission implicitly (RLS: `r.is_admin OR ...`);
   * the UI renders "all permissions" for these instead of a key list. */
  isAdmin: boolean;
  /** The `permissions.key` values granted to this role via `role_permissions`.
   * Empty for admin roles (they need no explicit grants). */
  permissionKeys: string[];
}

/** One membership_roles edge (which membership holds which role), so the UI can
 * count holders per role and render each member's role chips. */
export interface MemberRoleLink {
  membershipId: string;
  roleId: string;
}

/** Everything the roles section reads for the active org, in ONE payload. */
export interface RolesData {
  roles: RoleWithPermissions[];
  memberRoles: MemberRoleLink[];
}

/** list_roles takes no input — the org comes from ctx, not the caller. */
export interface ListRolesInput {}

/** Switch one member between Member and Admin in the caller's active org. */
export interface SetMemberRoleInput {
  membershipId: string;
  targetRole: "admin" | "member";
}

/** list_pending_logins takes no input — the org comes from ctx, not the caller. */
export interface ListPendingLoginsInput {}

/** Add a NEW user to the caller's active org as a plain member. Org is ctx, not input. */
export interface AddMemberInput {
  email: string;
  displayName: string;
  /** Optional Israeli mobile, for WhatsApp. Invalid → "invalidPhone". With no
   * email it is REQUIRED and becomes the identity (an internal address, #48). */
  phone?: string;
}

export interface StaffLogic {
  listMembers(input: ListMembersInput, ctx: Ctx): Promise<Member[]>;
  listRoles(input: ListRolesInput, ctx: Ctx): Promise<RolesData>;
  setMemberRole(
    input: SetMemberRoleInput,
    ctx: Ctx,
  ): Promise<{ membershipId: string; isAdmin: boolean }>;
  addMember(input: AddMemberInput, ctx: Ctx): Promise<{ userId: string }>;
  /** First-login link for an employee with no password yet (server-only, injected). */
  issueLoginLink(input: { userId: string }, ctx: Ctx): Promise<StaffLoginLink>;
  /** userIds in the active org that may still get a first-login link, and the
   * phone-only members who may get a reset link (#48). */
  listPendingLogins(
    input: ListPendingLoginsInput,
    ctx: Ctx,
  ): Promise<{ userIds: string[]; resetUserIds: string[] }>;
  /** The business's join link (#68) — ctx.orgId only; the DB checks members.manage. */
  getJoinLink(input: Record<string, never>, ctx: Ctx): Promise<{ code: string | null; error: JoinLinkRefusal | null }>;
  createJoinLink(input: Record<string, never>, ctx: Ctx): Promise<{ code: string | null; error: JoinLinkRefusal | null }>;
  revokeJoinLink(input: Record<string, never>, ctx: Ctx): Promise<{ error: JoinLinkRefusal | null }>;
  /** Waiting requests to join the active org (#68). */
  listJoinRequests(input: Record<string, never>, ctx: Ctx): Promise<{ requests: JoinRequest[] }>;
  /** Approve (adds them as a manual add would) or reject one request (#68). */
  decideJoinRequest(
    input: { requestId: string; decision: "approve" | "reject" },
    ctx: Ctx,
  ): Promise<{ error: JoinDecisionRefusal | null }>;
}

export function createStaffLogic({
  getRls,
  service,
  loginLinks,
}: {
  getRls: () => Promise<SupabaseClient>;
  service: SupabaseClient;
  /** Server-only (service client + request headers); a throwing stub on the client. */
  loginLinks: StaffLoginLinkOps;
}): StaffLogic {
  /** Does an account with this (internal) address exist already? Service read of
   * public.users — the same lookup addMemberToOrg uses to decide "link". */
  async function internalAddressTaken(email: string): Promise<boolean> {
    const res = await service.from("users").select("id").eq("email", email.toLowerCase()).maybeSingle();
    if (res.error) throw new Error("addFailed");
    return res.data !== null;
  }

  return {
    async listMembers(_input, ctx) {
      // ADMIN-ONLY, checked HERE on the server: the screen hides the tool from a
      // non-admin, but a server action can be called directly. ctx.isAdmin comes
      // from requireSession (an is_admin role in the active org), never the client.
      if (!ctx.isAdmin) throw new Error(ADMIN_ONLY_DENIED);
      // Through the SAME per-user RLS client the data-layer uses — never service.
      // RLS limits it to the caller's org; the emails come from an RPC the DB
      // answers only for that org's admin.
      const supabase = await getRls();
      const members = await listOrgMembersWithContacts(supabase, ctx.orgId);
      return members.map((m) => ({
        membershipId: m.membershipId,
        userId: m.userId,
        email: m.email,
        displayName: m.displayName,
        // Flatten the per-membership roles into one boolean: an admin holds ANY
        // is_admin role.
        isAdmin: m.roles.some((r) => r.isAdmin),
        joinedAt: m.joinedAt,
      }));
    },

    async listRoles(_input, ctx) {
      // Through the SAME per-user RLS client as listMembers — never service. The
      // role machinery (roles / role_permissions / permissions / membership_roles)
      // is READABLE by authenticated users; RLS scopes it to the caller's org tree,
      // so these plain selects return only this org's roles and assignments. This
      // is a READ — it mutates nothing (write paths are a later phase).
      const supabase = await getRls();

      // Roles defined in THIS org.
      const rolesRes = await supabase
        .from("roles")
        .select("id, name, is_admin")
        .eq("organization_id", ctx.orgId);
      if (rolesRes.error) throw new Error(rolesRes.error.message);
      const roleRows = (rolesRes.data ?? []) as Array<{
        id: string;
        name: string;
        is_admin: boolean;
      }>;
      const roleIds = roleRows.map((r) => r.id);

      // membership_roles edges for this org (membership_id -> role_id): holder
      // counts and each member's chips are derived from these.
      const mrRes = await supabase
        .from("membership_roles")
        .select("membership_id, role_id")
        .eq("organization_id", ctx.orgId);
      if (mrRes.error) throw new Error(mrRes.error.message);
      const memberRoles: MemberRoleLink[] = (
        (mrRes.data ?? []) as Array<{ membership_id: string; role_id: string }>
      ).map((m) => ({ membershipId: m.membership_id, roleId: m.role_id }));

      // role_permissions -> permissions for these roles. TWO plain selects joined
      // in JS (clearer than a nested select, and no nested-row typing to wrangle).
      const keysByRole = new Map<string, string[]>();
      if (roleIds.length > 0) {
        const rpRes = await supabase
          .from("role_permissions")
          .select("role_id, permission_id")
          .in("role_id", roleIds);
        if (rpRes.error) throw new Error(rpRes.error.message);
        const rpRows = (rpRes.data ?? []) as Array<{ role_id: string; permission_id: string }>;

        const permIds = [...new Set(rpRows.map((r) => r.permission_id))];
        const keyById = new Map<string, string>();
        if (permIds.length > 0) {
          const pRes = await supabase.from("permissions").select("id, key").in("id", permIds);
          if (pRes.error) throw new Error(pRes.error.message);
          for (const p of (pRes.data ?? []) as Array<{ id: string; key: string }>) {
            keyById.set(p.id, p.key);
          }
        }
        for (const rp of rpRows) {
          const key = keyById.get(rp.permission_id);
          if (!key) continue;
          const list = keysByRole.get(rp.role_id) ?? [];
          list.push(key);
          keysByRole.set(rp.role_id, list);
        }
      }

      const roles: RoleWithPermissions[] = roleRows.map((r) => ({
        id: r.id,
        name: r.name,
        isAdmin: r.is_admin,
        // Sorted so the same role renders its keys in a stable order run to run.
        permissionKeys: (keysByRole.get(r.id) ?? []).slice().sort(),
      }));

      return { roles, memberRoles };
    },

    async setMemberRole(input, _ctx) {
      // ONE atomic RPC through the SAME per-user RLS client as the read — NEVER
      // service. `public.set_member_role` resolves the org's Admin/Member roles and
      // does the add+remove in a single transaction, so a rejected demote leaves no
      // orphan role row. It runs SECURITY DEFINER, but the membership_roles triggers
      // still fire and still read auth.uid() (the caller), so a non-admin is still
      // refused and the last admin still can't be demoted — we do NOT re-check here;
      // we call and surface the DB's error (the data-layer maps it to a stable code).
      const { membershipId, targetRole } = input;
      const rls = await getRls();
      const { error } = await rls.rpc("set_member_role", {
        p_membership_id: membershipId,
        p_target_role: targetRole, // "admin" | "member"
      });
      if (error) throw new Error(error.message);
      return { membershipId, isAdmin: targetRole === "admin" };
    },

    async addMember(input, ctx) {
      // BOTH clients: the per-user RLS client (the actor — runs the members.manage
      // gate and the role-assignment write the DB re-decides per-row) and the
      // service client (creates the auth user/profile/membership). The org is
      // ALWAYS ctx.orgId — never the caller's claim. On any seam error we throw its
      // stable key so the action maps it (emailExists/notAllowed/... → IntentResult).
      // The phone is checked FIRST, so a bad number creates nothing.
      const rawPhone = (input.phone ?? "").trim();
      const phone = rawPhone ? normalizeIsraeliMobile(rawPhone) : null;
      if (rawPhone && !phone) throw new Error("invalidPhone");
      const typedEmail = input.email.trim();
      // Nobody types an internal address: it is built from the phone, never chosen.
      if (isInternalStaffEmail(typedEmail)) throw new Error("invalidEmail");
      // No email → the phone is the identity: an internal address built from it
      // (lib/staff-email.ts, ARCHITECTURE.md #48). Neither → nothing to add.
      if (!typedEmail && !phone) throw new Error("contactMissing");
      const internal = !typedEmail;
      const email = internal ? internalStaffEmail(phone!) : typedEmail;
      if (internal && (await internalAddressTaken(email))) throw new Error("phoneInUse");
      const password = newUserPassword();
      const rls = await getRls();
      // The form labels the name optional, but the seam rejects an empty name with
      // "invalidName". Fall back to the phone (internal address) or the email
      // local-part (as signup/ProfileView do) when the caller left it blank;
      // harmless on the existing-identity link path, which never writes a profile.
      const displayName = input.displayName.trim() || fallbackName(email);
      const result = await addMemberToOrg(rls, service, {
        email,
        displayName,
        organizationId: ctx.orgId,
        password,
      });
      if (result.error) throw new Error(result.error);
      const userId = result.userId!;
      // An internal address must belong to the account THIS add created. If another
      // add won the race between the check above and here, addMemberToOrg LINKED
      // that account into this org: undo exactly that membership (it did not exist
      // before — that would have been "alreadyMember") and refuse.
      if (internal && !result.created) {
        await service.from("memberships").delete().eq("user_id", userId).eq("organization_id", ctx.orgId);
        throw new Error("phoneInUse");
      }
      // Only an account THIS add CREATED may be flagged "pending password" (the
      // flag is what allows first-login links). addMemberToOrg LINKS an existing
      // identity instead of creating one; `created` says which path actually ran,
      // so there is no check-then-add race (an earlier "does it exist?" lookup
      // could be stale by the time the add runs).
      if (result.created) {
        // Best-effort: a failure here only means no login link for this
        // employee; the add stands. With a real email they can still use "forgot
        // password". An internal-address employee cannot (no mailbox), so that
        // failure is logged for the operator.
        // The phone (if any) is stamped in the same write, on this new account only.
        const marked = await loginLinks.markPendingPassword(userId, ctx, phone).catch(() => false);
        if (!marked && internal) {
          console.error("staff.add_member: no first-login flag on an internal-address account", userId);
        }
      }
      return { userId };
    },

    async issueLoginLink(input, ctx) {
      // All the security gates live in login-link-core.ts (members.manage in
      // ctx.orgId, target only in that org, "no password yet" flag for it, not admin).
      return loginLinks.issue(input, ctx);
    },

    async listPendingLogins(_input, ctx) {
      const { pending, reset } = await loginLinks.listPending(ctx);
      return { userIds: pending, resetUserIds: reset };
    },

    // --- The join link and its requests (ARCHITECTURE.md #68) ----------------
    // ALWAYS ctx.orgId, ALWAYS the RLS client (the manager's own JWT): the
    // database functions decide who may (members.manage in that org) and what
    // happens. No isAdmin check here — the rule is the database's.
    async getJoinLink(_input, ctx) {
      const r = await getJoinLink((await getRls()) as unknown as JoinDb, ctx.orgId);
      return "error" in r ? { code: null, error: r.error } : { code: r.code, error: null };
    },

    async createJoinLink(_input, ctx) {
      const r = await createJoinLink((await getRls()) as unknown as JoinDb, ctx.orgId);
      return "error" in r ? { code: null, error: r.error } : { code: r.code, error: null };
    },

    async revokeJoinLink(_input, ctx) {
      const r = await revokeJoinLink((await getRls()) as unknown as JoinDb, ctx.orgId);
      return { error: "error" in r ? r.error : null };
    },

    async listJoinRequests(_input, ctx) {
      return { requests: await listJoinRequests((await getRls()) as unknown as JoinDb, ctx.orgId) };
    },

    async decideJoinRequest(input, ctx) {
      // Only a request of the ACTIVE org (ctx.orgId): the screen lists those,
      // and the ai_log row is written under ctx.orgId, so a manager of two
      // businesses cannot decide A's request while B is active (review of
      // #68). The database then checks members.manage in the request's org.
      const db = (await getRls()) as unknown as JoinDb;
      const waiting = await listJoinRequests(db, ctx.orgId);
      if (!waiting.some((r) => r.id === input.requestId)) return { error: "notFound" };
      const r = await decideJoinRequest(db, input.requestId, input.decision);
      return { error: "error" in r ? r.error : null };
    },
  };
}
