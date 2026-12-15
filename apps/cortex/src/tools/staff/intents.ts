/**
 * Staff — the AI API ("the connection file", Standard §4). Six intents: the reads
 * `staff.list_members` and `staff.list_roles` (roles + permission keys + who holds
 * what, read-only), and the writes `staff.set_member_role` (Member↔Admin) and
 * `staff.add_member` (add a new user to the org as a plain member), plus the
 * first-login link pair `staff.issue_login_link` / `staff.list_pending_logins`
 * (see login-link-core.ts for who may get a link), and the business's join
 * link and its requests (`staff.get_join_link` / `create_join_link` /
 * `revoke_join_link` / `list_join_requests` / `decide_join_request`, #68).
 *
 * The handler delegates to `logic` (the only code that touches the client) and
 * receives `ctx` from the shell — it never fetches identity or writes SQL itself.
 *
 * NOTE (injected, not singleton): `logic` needs the RLS-client factory, created at
 * runtime, so intents are produced by `createStaffIntents(logic)` rather than
 * importing a global singleton.
 */
import { z } from "zod";
import { defineIntent } from "@platform/cortex-core";
import type { StaffLogic } from "./logic";

/** One org member as returned to the AI/views. `displayName` is nullable (a member
 * need not have set one); `isAdmin` drives the per-row role pill. */
const member = z.object({
  membershipId: z.string(),
  userId: z.string(),
  email: z.string(),
  displayName: z.string().nullable(),
  isAdmin: z.boolean(),
  joinedAt: z.string(),
});

/** One org role plus its flattened permission keys (empty for admin roles). */
const roleWithPermissions = z.object({
  id: z.string(),
  name: z.string(),
  isAdmin: z.boolean(),
  permissionKeys: z.array(z.string()),
});

/** One membership_roles edge — which membership holds which role. */
const memberRoleLink = z.object({
  membershipId: z.string(),
  roleId: z.string(),
});

/** A refusal about the join link the screen explains (#68). */
const joinLinkRefusal = z.enum(["notAllowed", "notBusiness"]);
const joinDecisionRefusal = z.enum([
  "notFound",
  "notPending",
  "notAllowed",
  "notBusiness",
  "returningLastAdmin",
  "noMemberRole",
  "staffAccount",
]);
/** One waiting request. Email / phone are null unless the DB allows them (#60). */
const joinRequest = z.object({
  id: z.string(),
  userId: z.string(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  createdAt: z.string(),
});

export function createStaffIntents(logic: StaffLogic) {
  return [
    defineIntent({
      name: "staff.list_members",
      description: "List the members of the current organization with their contact (admin only)",
      input: z.object({}),
      output: z.array(member),
      handler: (input, ctx) => logic.listMembers(input, ctx),
    }),

    defineIntent({
      name: "staff.list_roles",
      description:
        "List the roles of the current organization, their permission keys, and role assignments",
      input: z.object({}),
      output: z.object({
        roles: z.array(roleWithPermissions),
        memberRoles: z.array(memberRoleLink),
      }),
      handler: (input, ctx) => logic.listRoles(input, ctx),
    }),

    defineIntent({
      name: "staff.set_member_role",
      description: "Switch a member between Admin and Member in the current organization",
      input: z.object({
        membershipId: z.string(),
        targetRole: z.enum(["admin", "member"]),
      }),
      output: z.object({ membershipId: z.string(), isAdmin: z.boolean() }),
      handler: (input, ctx) => logic.setMemberRole(input, ctx),
    }),

    defineIntent({
      name: "staff.add_member",
      description: "Add a new user to the current organization as a member",
      // phone: optional Israeli mobile (any common spelling; the server checks it).
      input: z.object({
        email: z.string(),
        displayName: z.string(),
        phone: z.string().max(40).optional(),
      }),
      output: z.object({ userId: z.string() }),
      handler: (input, ctx) => logic.addMember(input, ctx),
    }),

    defineIntent({
      name: "staff.issue_login_link",
      description:
        "Create a one-time first-login link for a member of the current organization who has not chosen a password yet",
      input: z.object({ userId: z.string() }),
      output: z.object({
        link: z.string(),
        orgName: z.string(),
        expiresInMinutes: z.number(),
        phone: z.string().nullable(),
        // True for a password RESET of a phone-only employee (#48) — audited.
        reset: z.boolean(),
      }),
      // The link IS a password reset — never into the ai_log audit row.
      redactInLog: ["link"],
      handler: (input, ctx) => logic.issueLoginLink(input, ctx),
    }),

    // --- The business's join link and its requests (ARCHITECTURE.md #68) -----
    // The org is ctx.orgId; the database checks members.manage in it.
    defineIntent({
      name: "staff.get_join_link",
      description: "Read the current organization's open join link code (managers only)",
      input: z.object({}).strict(),
      output: z.object({ code: z.string().nullable(), error: joinLinkRefusal.nullable() }),
      // The code is a secret — never into the ai_log audit row.
      redactInLog: ["code"],
      handler: (input, ctx) => logic.getJoinLink(input as Record<string, never>, ctx),
    }),

    defineIntent({
      name: "staff.create_join_link",
      description:
        "Create a new join link for the current organization; the previous one stops working (managers only)",
      input: z.object({}).strict(),
      output: z.object({ code: z.string().nullable(), error: joinLinkRefusal.nullable() }),
      redactInLog: ["code"],
      handler: (input, ctx) => logic.createJoinLink(input as Record<string, never>, ctx),
    }),

    defineIntent({
      name: "staff.revoke_join_link",
      description: "Cancel the current organization's join link (managers only)",
      input: z.object({}).strict(),
      output: z.object({ error: joinLinkRefusal.nullable() }),
      handler: (input, ctx) => logic.revokeJoinLink(input as Record<string, never>, ctx),
    }),

    defineIntent({
      name: "staff.list_join_requests",
      description: "List the requests waiting to join the current organization (managers only)",
      input: z.object({}).strict(),
      output: z.object({ requests: z.array(joinRequest) }),
      // Names, emails and phones of people who are not members yet — kept out
      // of the ai_log audit row (redaction is per top-level key).
      redactInLog: ["requests"],
      handler: (input, ctx) => logic.listJoinRequests(input as Record<string, never>, ctx),
    }),

    defineIntent({
      name: "staff.decide_join_request",
      description: "Approve or reject one request to join the organization (managers only)",
      input: z.object({ requestId: z.string().uuid(), decision: z.enum(["approve", "reject"]) }).strict(),
      output: z.object({ error: joinDecisionRefusal.nullable() }),
      handler: (input, ctx) => logic.decideJoinRequest(input, ctx),
    }),

    defineIntent({
      name: "staff.list_pending_logins",
      description:
        "List members of the current organization who have not chosen a password yet, and phone-only members who may get a password reset link",
      input: z.object({}),
      output: z.object({ userIds: z.array(z.string()), resetUserIds: z.array(z.string()) }),
      handler: (input, ctx) => logic.listPendingLogins(input, ctx),
    }),
  ];
}
