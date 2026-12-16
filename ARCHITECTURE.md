# Architecture Decisions

This document records key architectural decisions and the reasoning behind them.

> **Cortex is the product (see #34).** Decisions #1–#26 were made for the earlier
> `apps/web` + `apps/mobile` platform, which has been removed. They stay here as
> history, and the parts that still hold (RBAC, RLS, multi-tenancy, strict TS, CI)
> still apply. The removed code is recoverable from commit `4e356f2`.

## 1. Monorepo with Turborepo + pnpm

**Decision:** Use Turborepo for orchestration and pnpm for workspace management.

**Reasoning:** A monorepo enables code sharing (types, utilities, auth logic, design tokens) across web and mobile platforms while maintaining clear package boundaries. Turborepo optimizes task execution with intelligent caching and parallelization. pnpm reduces disk space and installation time compared to npm/yarn, making development faster. This combination is used by major projects (Vercel, Next.js) and has proven scalability.

---

## 2. Separate UI per Platform, Shared Design Tokens

**Decision:** Create platform-specific apps (Next.js for web, Expo for mobile) with a shared `@platform/ui` component library and `@platform/config` for design tokens.

**Reasoning:** Web and mobile have different UI frameworks and constraints. Rather than force a single component library, each platform gets optimized implementations (React for web, React Native for mobile). Sharing design tokens (colors, spacing, typography) ensures visual consistency across platforms without forcing code reuse where it doesn't fit. This approach balances DRY principles with platform-specific best practices.

---

## 3. Role-Based Access Control (RBAC) Over Hardcoded Roles

**Decision:** Implement RBAC in `@platform/auth` as the foundation, allowing dynamic role and permission definitions.

**Reasoning:** Hardcoding roles (admin, user, etc.) into the codebase creates brittleness: every new role or permission change requires code redeploy. RBAC decouples permissions from code, allowing business teams to manage roles without engineering involvement. This scales better as the platform grows across multiple business domains with varying permission models.

---

## 4. Secrets via Environment Variables, Not Committed Code

**Decision:** Store all secrets (Supabase keys, API tokens) in `.env` files (gitignored) or CI/CD platform secrets.

**Reasoning:** Committing secrets to version control (even to a private repo) is a major security vulnerability. Using environment variables at runtime, loaded from `.env` in development and from CI/CD platforms in production, ensures secrets never touch source control. The `.env.example` file documents required variables without exposing values.

---

## 5. TypeScript Strict Mode Everywhere

**Decision:** Enable `strict: true` in `tsconfig.strict.json` and extend it across all packages.

**Reasoning:** Strict mode catches entire categories of bugs at compile time (null/undefined, implicit any, unused variables). While it requires more upfront type annotations, it dramatically reduces runtime errors and improves code maintainability. This is especially important in a monorepo where code is shared across multiple applications.

---

## 6. Conventional Commits with Husky Hooks

**Decision:** Use Conventional Commits format with commitlint and husky to enforce commit standards and run checks.

**Reasoning:** Conventional Commits create a human-readable, machine-parseable commit history that enables automated changelog generation, semantic versioning, and better collaboration. Husky pre-commit hooks run linting and type checks before commits, preventing broken code from reaching main branch. This scales well as the team grows.

---

## 7. GitHub Template Repository for Spawning Projects

**Decision:** This repository can be marked as a GitHub template to spawn new projects with all infrastructure ready.

**Reasoning:** Onboarding new projects or teams is often slow due to boilerplate setup. Using this as a template means new projects start with production-ready infrastructure (monorepo structure, configs, CI/CD hooks) immediately, without reinventing the wheel. Reduces setup friction from days to minutes.

---

## 8. Turborepo Pipeline Configuration

**Decision:** Define `build`, `lint`, `typecheck`, and `dev` pipelines in `turbo.json`.

**Reasoning:** Explicit pipeline configuration makes task dependencies clear and enables Turborepo's caching and parallelization. Developers understand what tasks run and in what order. CI/CD can reuse the same pipeline configuration, reducing duplication and ensuring consistency between local and remote environments.

---

## 9. pnpm Workspaces for Monorepo Management

**Decision:** Use pnpm's native workspace feature instead of Lerna or Yarn workspaces.

**Reasoning:** pnpm workspaces are simpler than Lerna (no extra abstraction layer), more efficient than Yarn (stricter node_modules structure), and have become the industry standard for modern monorepos. pnpm's strict module resolution catches accidental dependencies that Yarn/npm would allow, leading to better package hygiene.

---

## 10. Multi-Tenant RBAC with Roles on the Membership

**Decision:** Model tenancy around `organizations`, link users to orgs via a
`memberships` table, and attach a user's roles to that membership (not to the
user). Roles are per-organization, editable *data*; permissions are global,
code-defined, seeded values. Effective access = union of permissions across a
membership's roles (admin role implies all). Every org-scoped table carries
`organization_id`.

**Reasoning:** Putting roles on the membership lets one person be an admin in
org A and read-only in org B without duplicating identities, which is essential
for a platform serving many independent tenants. Separating editable roles
(data) from fixed permissions (code) lets each org's admins manage their own
roles safely while engineers retain control over the atomic actions the app
enforces. A uniform `organization_id` column is the key RLS will later use to
guarantee tenant isolation at the database level.

**Same-organization integrity enforced in the schema.** The
`membership_roles` join carries its own `organization_id` and references both
parents through composite foreign keys (`(membership_id, organization_id)` and
`(role_id, organization_id)`). Sharing one `organization_id` value across both
keys makes it physically impossible to attach one org's role to another org's
membership — a cross-tenant privilege leak. We deliberately enforce this in the
database rather than trusting application code.

**Multiple admin roles allowed.** `is_admin` may be true on more than one role
per organization; a generic platform should not cap admin roles. The "never
leave an org with zero admins" guard belongs in application logic, not a schema
restriction.

**Status / sequencing:** Delivered in steps. Step 1 (this milestone) adds the
core tables, indexes, and seed permissions with **no RLS**, and was applied to
the Supabase cloud project on 2026-06-05 (migration `20260605000001`). Row
Level Security is deliberately deferred to a separate, individually-reviewed
migration so the access-control rules can be audited in isolation. Until RLS
lands, tenant isolation is not enforced by the database. See
`packages/db/SCHEMA.md`.

---

## 11. RLS for Tenant Isolation; Action Permissions in the App Layer

**Decision:** Use Postgres Row Level Security as the database-level guarantee of
**tenant isolation** — a user can only read rows belonging to organizations they
are a member of — and keep **action-level permission checks** (who may invite,
edit roles, delete, etc.) out of RLS, deferring them to `@platform/auth`.
Membership checks inside policies are implemented via `SECURITY DEFINER` helper
functions in a private, non-API-exposed schema, marked `STABLE` with
`SET search_path = ''`.

**Reasoning:** RLS is the right place for "which org's data can I see" because
it enforces isolation even if application code is buggy — the strongest possible
boundary between tenants. It is the *wrong* place for "what am I allowed to do",
which is richer, changes often, and is better expressed as explicit permission
checks in the auth layer; baking that into SQL policies would couple isolation
to business rules and make both brittle. The `SECURITY DEFINER` helpers are
required to avoid the classic RLS **infinite-recursion** footgun: a membership
policy that re-queries `memberships` would recurse, so the lookup runs in a
function whose owner privileges bypass RLS. `search_path = ''` plus full schema
qualification closes the SECURITY DEFINER search-path-hijack vulnerability.

**Status / sequencing:** Applied to the Supabase cloud project (migration
`20260605000002`). **SELECT policies only** for now; INSERT/UPDATE/DELETE remain
unpolicied (therefore denied for normal users) until `@platform/auth` defines
the action-level model. Server-side code using the secret key runs as
`service_role` and bypasses RLS. See `packages/db/SCHEMA.md`.

---

## 12. Web App: Next.js App Router, next-intl, Token-Driven Theming, @supabase/ssr

**Decision:** Build `apps/web` on **Next.js (App Router, latest stable — v16)**
with TypeScript strict, consuming the shared `@platform/*` packages via
`transpilePackages` (the packages ship raw TS, no build step). Four sub-decisions:

- **i18n with next-intl, locale-prefixed routing.** Routes are prefixed
  (`/he`, `/en`) with `he` as the default; `<html dir>` is derived from the
  locale (RTL for Hebrew). Translations and the locale list live in
  `@platform/i18n` as the single source of truth — apps never copy translations.
- **Token-driven theming via CSS variables.** `@platform/config` emits CSS
  variables for each theme from the design tokens; Tailwind v4 utilities are
  mapped (`@theme inline`) onto those variables. Switching themes is just
  toggling `data-theme` on `<html>`. The choice is stored in a **cookie** and
  applied **server-side**, so the first paint is correct (no flash, no hydration
  mismatch) — chosen over `localStorage`, which is unavailable during SSR.
- **@supabase/ssr for auth-ready data access.** Cookie-based browser and server
  clients (the current Supabase App Router pattern). The factories live in
  `@platform/db` and are **framework-agnostic** (the server one takes a cookie
  adapter), so the package never imports `next/*` — apps depend on packages, not
  the reverse.
- **Theming/i18n state is server-derived.** Locale comes from the URL; theme
  from a cookie. Both are read on the server so rendering is deterministic.

**Reasoning:** The App Router is the current Next.js default and the only
actively developed model. Putting locales/messages/tokens in shared packages
keeps web and (future) mobile consistent and avoids duplication, honoring the
monorepo philosophy. Cookie-based theme + server rendering is the clean,
SSR-correct way to avoid the theme/RTL flash that plagues client-only
approaches. Keeping the Supabase factories framework-agnostic preserves package
boundaries and lets mobile reuse them later.

**Notes:** Next.js 16 raised the floor to **Node ≥ 20.9**, made Turbopack the
default bundler, renamed the `middleware` convention to `proxy`, and removed
`next lint` (we lint with ESLint flat config + `@next/eslint-plugin-next`
directly). The home page's Supabase health check reads the global `permissions`
catalog; to support that public read, the catalog was made anon-readable
(migration `20260608000001`) — tenant data remains members-only.

---

## 13. Authentication via Supabase + @supabase/ssr; RBAC Resolution in @platform/auth

**Decision:** Use Supabase email/password auth with the `@supabase/ssr`
cookie-based session pattern for the Next.js App Router. The auth/RBAC *logic*
lives in `@platform/auth` as **UI-agnostic functions that take a Supabase
client** (`signIn`, `signOut`, `getCurrentUser`, `getUserOrganizations`,
`getEffectivePermissions`, `hasPermission`). Effective permissions are resolved
as the union of permissions across all roles on the user's membership in an org,
with an `is_admin` role implying all permissions.

**Route protection:** the proxy (`@supabase/ssr` session refresh, composed with
next-intl) keeps tokens fresh, but the actual guard is enforced **in the
protected server component** via `getCurrentUser` (redirect to login if absent).
We never rely on middleware alone for protection — middleware can be bypassed
and runs before the data layer; the server-side check is authoritative.

**Reasoning:** Keeping auth/RBAC as client-injected functions (no `next/*` or
React imports) means mobile can reuse the exact same logic later — honoring the
monorepo philosophy. `@supabase/ssr` is the current, supported way to do
cookie-based SSR auth in the App Router. Resolving permissions in the app layer
(rather than in SQL/RLS) keeps RLS focused purely on tenant isolation (decision
#11) while permission *checks* — which are richer and change often — live in
code. Because these helpers run as the current user, RLS automatically scopes
every query to that user's data, so the resolution can't leak across tenants.

**Login flow:** a server action calls `signIn` (which sets the session cookies
server-side) then redirects to the dashboard; errors are returned as i18n keys
and rendered translated (he/en). Logout is a server action calling `signOut`.

**Browser-back on the login page:** the normal landing → login → back path works
(login is served `200`; every "Sign in" link is locale-prefixed, so no bare
`/login` 307 enters history). The one case where the browser back button appears
"stuck" on `/login` is the *auth-redirect trap*: after logout (or session
expiry) you're sent to login, and pressing Back returns to a protected page whose
server-side guard immediately re-redirects to login (on client navigation this
arrives as a `REDIRECT` directive in the RSC payload, applied as a history
replace). This is **intentional** — being able to navigate Back into a protected
page after logout would be a security regression — so we do not weaken the guard.
The login page instead always offers a reliable way out via a home wordmark and
an explicit "back to home" link.

---

## 14. Permission-Checked Write Policies (DB-Enforced Authorization)

**Decision:** Open up writes **one path at a time**, each gated by an RLS policy
that calls a `SECURITY DEFINER` helper to check the acting user's *permission* in
the row's organization — so authorization for mutations is enforced at the
database level, not only in app code. The first such path is `membership_roles`
(assign/unassign a member's roles), gated by the `members.manage` permission via
`private.auth_user_has_permission(org_id, permission_key)`.

**Reasoning:** RLS already guarantees tenant isolation (decision #11); this
extends the same database-level guarantee to *who may write what*. Even if the
app layer has a bug or is bypassed, the database refuses unauthorized writes. We
follow Postgres/Supabase conventions: INSERT uses `WITH CHECK`, DELETE uses
`USING`, UPDATE uses both; the permission helper is recursion-safe (SECURITY
DEFINER bypasses RLS on the joined tables), `STABLE`, and `search_path`-locked,
matching our read helpers. RLS gates rows, so the role also receives the DML
**table grant** (`authenticated` gets INSERT/UPDATE/DELETE on `membership_roles`
only). Opening one table at a time keeps each authorization decision reviewable.

**Org isolation:** the policy keys on the row's `organization_id`, and the
composite foreign keys from Step 1 prevent that id from being spoofed to another
org — so `members.manage` in org A cannot mutate `membership_roles` in org B
(verified end-to-end as seeded users).

**Guardrail (revisit):** `members.manage` is currently granted only to admin
roles, so only admins can (re)assign roles and a member cannot self-escalate. If
that permission ever becomes grantable to non-admins (e.g. via a future admin
UI), add explicit guards — forbid removing an org's last admin, forbid
self-escalation — in app logic and/or stricter policies before doing so.

---

## 15. Permission-Aware UI (Ask "Is This Allowed?", Not "Is This an Admin?")

**Decision:** UI that gates privileged actions asks the permission system —
`hasPermission(user, org, 'members.manage')` from `@platform/auth` — rather than
checking `isAdmin` directly. The member-management screen shows role-editing
controls only when that permission is present; otherwise it renders read-only.
The write itself goes through the **authenticated** Supabase client so **RLS is
the real enforcer** — the UI gating is UX, not the security boundary.

**Reasoning:** Keying UI on permissions (not roles) is what makes the RBAC model
generic: when permissions later become editable per-org, the same screen adapts
with no code change, and a non-admin role granted `members.manage` would simply
see the controls. Crucially, hiding controls is never trusted for security — a
member who forges a request is still denied by the RLS write policy (decision
#14), which we verified end-to-end. The web app only ever uses the publishable
(anon) key; the secret key is never shipped to the client.

**Last-admin guard:** preventing an org from being left with zero admins is
enforced at **two layers**. The server action still counts admins before
demoting (fast UX feedback), but the real boundary is now in the **database**: a
deferrable constraint trigger on `membership_roles`
(`membership_roles_keep_org_admin`, migration `20260609000005`) rejects any
DELETE/UPDATE that would strip an existing org's last `is_admin` assignment —
verified to hold even against a direct `service_role` call, while still allowing
legitimate org/user cascade teardown (it evaluates the transaction's final state
at commit). See `packages/db/SCHEMA.md`.

---

## 16. Server-Side Privileged User Creation (Secret Key, Permission-Checked)

**Decision:** Adding a brand-new user to an organization (create the Supabase
auth user + `public.users` profile + membership + initial role) runs in a
**server action** using the **secret/service-role key**, because it must create
an `auth.users` row — an operation RLS/anon cannot perform. The secret key is
reached only through a single `server-only` module
(`apps/web/src/lib/supabase/admin.ts` → `@platform/db` `createAdminDbClient`),
and the action authorizes the request *before* touching that client by
re-checking `hasPermission(authClient, user.id, orgId, 'members.manage')` with
the **authenticated** (RLS-scoped) client.

**Reasoning:** This is the deliberate, narrow exception to "the web app only
uses the anon key" (decision #15): user creation genuinely needs elevated
privilege, so it is isolated server-side and fenced off from the client. The
`server-only` import makes an accidental client import a **build error**, and
the env var has no `NEXT_PUBLIC_` prefix, so Next.js can never inline it into a
client bundle (verified: the key is absent from `.next/static`). Authorization
is **never** trusted from the client — hiding the "Add user" button is UX, while
the server-side `hasPermission` re-check is the security boundary. That same
check **also enforces tenant isolation for the create**: `hasPermission` returns
false unless the acting user has a `members.manage` membership in the *target*
org, so an Org A admin cannot create users in Org B. Creation is **atomic-ish** —
the auth user is created first and, if any later insert fails, it is deleted
again (FK `ON DELETE CASCADE` removes the profile/membership/role), so a failure
never leaves a half-provisioned user.

**Note — why not a DB write policy (like #14)?** `membership_roles` writes are
gated in the database because both anon and service paths touch the same table.
User creation is different: it *requires* `service_role` to make the `auth.users`
row, so the authorization check lives in the server action (app layer), with the
secret key confined to `server-only` code. The created member's roles still flow
through the same `membership_roles` table whose composite FKs guarantee
same-org integrity.

**Dev shortcut, fenced off from production:** in development new users get a
known temporary password (`123456`, matching the seed) so the demo can log in
immediately. In production that known password is **never** used — it would be a
backdoor — so `newUserPassword()` falls back to a cryptographically random,
never-disclosed password (`NODE_ENV` gate), and the in-app "temp password" hint
is hidden. A real deployment must still wire an email invite / magic link or a
forced reset on first login before this is user-facing (flagged in
`packages/db/SCHEMA.md`); the random-password fallback only guarantees no
backdoor exists in the meantime. The duplicate-email path returns a friendly
translated error; because the action is admin-gated, the resulting
registration-status disclosure is limited to trusted admins.

---

## 17. Platform-Owner (Super Admin) Layer — Server-Side Cross-Org Provisioning

**Decision:** Introduce an access level **above** organization admins — the
**platform owner** — who onboards new client organizations (create org + first
admin). Owner status lives in a dedicated, fully-sealed `platform_admins` table
(PK → `auth.users`), checked by a `public.auth_user_is_platform_owner()`
`SECURITY DEFINER` RPC. Crucially, super-admin power is **server-side only**: we
add **no** cross-org RLS policies (approach (b)); every super-admin operation
runs through the **service-role key** behind an app-level owner re-check
(`createOrganizationWithFirstAdmin` in `@platform/auth`, with rollback).

**Reasoning:** This layer sits *above* tenant isolation, so it is the most
security-sensitive construct in the system and is designed to minimize blast
radius. A dedicated table (not a boolean on `users`) is explicit, auditable, and
gets its own sealed surface. **No-self-assignment is guaranteed** by RLS-enabled
+ zero-policies + `REVOKE ALL` from `anon`/`authenticated`: the publishable key
has no privilege on the table at all, so the *only* way to mint an owner is
server-side as `service_role` (us, via migration/seed). We chose approach (b)
over widening client-facing RLS with `OR auth_user_is_platform_owner()` because
(b) leaves tenant isolation **byte-for-byte unchanged** — an owner gains zero
extra power through their normal session, and a stolen owner JWT cannot read
cross-org via the public API (you'd need the server-only secret key). The cost —
super-admin features must be server actions — is appropriate for an onboarding
tool. Verified end-to-end (15/15): owner creates an org whose first admin then
sees/manages only that org; a non-owner is rejected server-side; existing
isolation (Org A ⇎ Org B, member cannot write roles) is unchanged; and no client
path can insert into `platform_admins`.

**Accepted advisor findings:** the security advisor reports two new, intended
findings — INFO `rls_enabled_no_policy` on `platform_admins` (that *is* the
sealed table) and WARN `authenticated_security_definer_function_executable` on
the owner-check RPC. The latter is reviewed as safe: the function is parameterless
and returns only the caller's own boolean (no enumeration), and `SECURITY
DEFINER` is required to read the sealed table; granting `authenticated` execute
is deliberate. See `packages/db/SCHEMA.md`.

**Dev shortcut (same caveat as #16):** the dev seed marks `owner@platform.test`
with `123456`, and `createOrganizationWithFirstAdmin` takes the first admin's
password from its caller. The super-admin UI's create action uses the same
`NODE_ENV` gate as add-member (dev `123456`; production mints a random,
never-disclosed password) — production must still wire invite/reset.

**PART 2 — the super-admin screen (`apps/web/.../[locale]/platform`).** The owner
guard pattern from #13 is extended one notch: the page's server component
redirects to `/dashboard` unless `isPlatformOwner` (the boundary; the dashboard's
owner-only nav link is just UX), and **only after** that check passes does it
build the service-role client to list **all** organizations — because, by the
approach-(b) choice above, the publishable client cannot read cross-org. The
create-organization server action re-verifies ownership server-side before
building the privileged client (never trusting the page guard), then delegates to
`createOrganizationWithFirstAdmin`. The service-role key is confined to the
`server-only` admin module and verified absent from the client bundle. Verified
end-to-end against the running app (10/10 HTTP checks: unauthenticated→login,
org-admin/member→dashboard, owner→200 with all orgs, RTL `/he`) plus the
data-layer harness (15/15).

---

## 18. Internal Org Chat — DB-Enforced Isolation + Anti-Forgery (data layer)

**Decision:** Model internal chat as an org-scoped `messages` table
(`organization_id`, `sender_id → users`, `content`, `created_at`) governed
entirely by RLS: **SELECT** is gated on `auth_user_is_member_of(organization_id)`
(our recursion-safe SECURITY DEFINER helper), and **INSERT** (`WITH CHECK`)
requires both org membership **and** `sender_id = auth.uid()`. No UPDATE/DELETE
policies (messages are immutable for now). This is PART 1 (data + RLS); realtime
delivery and UI follow in PART 2.

**Reasoning:** Chat is just another org-scoped resource, so it reuses the exact
tenant-isolation pattern (decision #11) rather than inventing anything — org A
can never read org B's messages, enforced by the database. The one chat-specific
addition is the `sender_id = auth.uid()` check: identity in a chat is
load-bearing, so "you can only post as yourself" must be a hard DB guarantee, not
an app convention — otherwise a crafted request could attribute a message to
another user even within the same org. Keeping messages immutable for now avoids
designing edit/delete semantics (and their policies) before they're needed.
Verified live (6/6): post+read within your org; cross-org read and insert both
denied; forged `sender_id` rejected with no row landing. The security advisor
reports no new findings. See `packages/db/SCHEMA.md`.

**PART 2 — realtime delivery (`messages` in the `supabase_realtime`
publication).** Live updates use Supabase **Postgres Changes** (subscribe to
`messages` INSERTs filtered by `organization_id`), chosen because **Postgres
Changes already enforces RLS**: Realtime only delivers a row to a subscriber who
may `SELECT` it, so our existing members-only policy *is* the channel
authorization — a client that tampers with the subscription `filter` to another
org still receives nothing (the filter is a pre-filter; RLS is the boundary).
The newer `realtime.messages` authorization is only for Broadcast/Presence, so
nothing extra is needed. This was the security-critical question, so it was
verified directly over the websocket (5/5): two same-org users receive each
other's messages live, while an Org B client subscribed (with a filter tampered
to Org A) receives **zero** Org A messages. The chat page server-renders recent
history and the client sends through the **authenticated** client (so the
`sender_id = auth.uid()` policy stays the enforcer); the secret key is never
involved. UI/realtime lives in `apps/web/.../dashboard/chat`.

---

## 19. Soft Deletes via `deleted_at`, Hidden Through the RLS Helpers

**Decision:** Give `organizations`, `memberships`, and `messages` a nullable
`deleted_at timestamptz` (NULL = active) and treat "delete" as **soft** for them.
Soft-deleted rows are hidden by (a) adding `deleted_at IS NULL` to each SELECT
policy and (b) making the recursion-safe membership helpers **deleted_at-aware**
(a membership counts only if it *and* its org are active), so soft-deleting a
parent hides its children automatically. Soft-delete *writes* set `deleted_at`
server-side as `service_role`. `ON DELETE CASCADE` is kept for genuine hard
purges. `roles`, the join tables, and `permissions` stay hard-delete.

**Reasoning:** Once real data exists, physical `ON DELETE CASCADE` throws away
exactly the history that tenant offboarding, audit, and accidental-deletion
recovery need. `deleted_at` keeps the rows. Hiding via the *helpers* (not by
propagating `deleted_at` to every child) reuses the machinery that already gates
org-scoped visibility, so it stays consistent with the existing model and a
single org soft-delete cleanly removes the whole tenant from view. Crucially,
these are **read-narrowing** changes only — they add filtering, never widen
access — so tenant isolation is provably unchanged (re-verified: the soft-delete
harness plus every prior isolation harness pass). Writing soft-deletes as
`service_role` avoids the documented RLS trap where an `UPDATE ... RETURNING` that
sets `deleted_at` makes the returned row fail the SELECT policy.

**`users` deferred — explicit decision.** We do **not** add `users.deleted_at`
now. Removing a person from an organization is modeled as soft-deleting their
**membership**, not the global user identity. A `users.deleted_at` would (a) break
message attribution — hiding the profile makes a former member's past messages
render without a name — and (b) not actually disable their `auth.users` login,
which is the part that matters for "deactivation." A real account-deactivation
feature (coordinating `public.users` *and* `auth.users`, e.g. ban/delete the auth
user) will revisit this deliberately; until then, membership soft-delete covers
the common offboarding case. See `packages/db/SCHEMA.md`.

---

## 20. Vendor-Agnostic Observability (Logging + Error Reporting)

**Decision:** All logging and error reporting goes through a small in-house
abstraction, `@platform/observability` — never a vendor SDK directly. It exposes
`logger.{debug,info,warn,error}` (structured JSON console lines) and
`captureException(err, context?)`. The error-reporting backend is **pluggable**
via `setErrorReporter`: the web app registers a **Sentry** adapter from its
instrumentation **only when `SENTRY_DSN` (server) / `NEXT_PUBLIC_SENTRY_DSN`
(client) is set**; with no DSN, the default is structured console logging and
nothing else. The package is vendor- *and* framework-agnostic (zero vendor deps);
the Sentry SDK is only ever touched in two adapter files in `apps/web`.

**Reasoning:** This mirrors how `@platform/db` abstracts Supabase — a project
spawned from this template can swap monitoring vendors by editing one adapter, or
disable it by leaving the DSN empty, without touching app code. Following current
`@sentry/nextjs` practice (`instrumentation.ts` `register()` + `onRequestError`,
`instrumentation-client.ts`), the Sentry adapter is **dynamically imported and
DSN-gated**, so it never initializes (and isn't loaded) when unused.

**Security — redaction is a single chokepoint.** Every context object and error
message/stack passes through `redact()` before any sink (console *or* reporter),
scrubbing sensitive **keys** (password, token, secret, authorization, cookie,
dsn, service_role, jwt, session, email, …) and sensitive **values** (Supabase
`sb_secret_…`/`sb_publishable_…` keys, JWTs, `Bearer …`, email local-parts).
Server actions log **identifiers** (`userId`, `orgId`, `organizationId`) — never
emails, names, passwords, tokens, or the secret key. `onRequestError` logs only
request method/route, never headers (which carry auth cookies). Verified (21/21):
secrets of every shape are scrubbed while identifiers survive; the real secret key
is absent from the client bundle. No DSN is ever hardcoded — all via env
(`.env.example`).

---

## 21. User-Facing Error States — Calm, Localized, Never Technical

**Decision:** Users never see a raw stack trace, error message, or white screen.
Every failure surfaces a **calm, translated, themed** state, while the technical
detail goes only to the logger (decision #20). Concretely: a route error boundary
(`[locale]/error.tsx`) with a retry action; a localized 404
(`[locale]/not-found.tsx`) reached for any unknown in-locale path via a catch-all
(`[locale]/[...rest]`) that funnels Next's otherwise-default 404 through our page;
a last-resort `global-error.tsx`; and form/action flows that render only
**translated** error keys (never `error.message`) plus pending/disabled loading
feedback. The one place that echoed a raw DB error to the user (the home health
check) now logs it and shows a translated message.

**Reasoning:** Raw errors are both a poor experience and a security risk — stack
traces and DB messages can leak internals. Routing all error UI through i18n keys
guarantees nothing technical reaches the screen, and pairing it with the
observability layer means the detail is still captured for operators. The 404
catch-all is required because Next renders its *non-localized* default 404 for
unmatched routes; funneling them through `notFound()` keeps every error state
on-brand, in the user's language and theme (he/en, RTL/LTR). Verified: the 404
renders translated in both locales with `dir="rtl"` for Hebrew, and the boundaries
render only `t()` strings (the error `digest` is logged, never displayed).

---

## 22. CI Gate — Static Checks on Every Push and PR

**Decision:** A GitHub Actions workflow (`.github/workflows/ci.yml`) runs
`pnpm install` → `pnpm lint` → `pnpm typecheck` → `pnpm build` (turbo, whole
monorepo) on every push to `main` and every PR targeting `main`, with each as a
separate failing step. It runs **only static checks** — no secrets, no live
Supabase. Node 20 (engines `>=20.9`), pnpm from `packageManager`, pnpm store
cached.

**Reasoning:** This is the automated gate that catches regressions before merge —
exactly the class that slipped through before every package had its own
`typecheck` task. Keeping it to lint/typecheck/build means it needs no secrets and
stays fast and deterministic; DB-dependent tests/e2e belong in a later, separate
job wired to CI secrets once those tests exist. `pnpm-lock.yaml` is **committed**
and CI installs with `--frozen-lockfile`, so the gate is reproducible — the
install fails if a manifest and the lockfile disagree, making "works in CI" the
same as "works for a teammate cloning the repo".

---

## 23. Landing Page — Temporary Explainer, Internals-Safe, Demo Fenced

**Decision:** The home page (`/[locale]`) is a designed **landing/explainer** for
semi-technical partners (hero, what-this-is, architecture, security, why-it-
matters, demo access), token-driven so both themes + RTL/LTR work, fully i18n
(he/en), with a distinctive bilingual serif display face. It is **temporary
content** — real product marketing will replace it. Two rules govern it: (1) the
copy describes the *approach*, never exploitable internals (no table/helper names,
no project refs — verified absent from the rendered HTML of both locales); (2) the
**demo-access** block (the seeded logins + shared password) is **safe by default**
— it renders in development but, in a production build, ONLY when
`NEXT_PUBLIC_SHOW_DEMO_ACCESS=1` is explicitly set (for a dedicated evaluation
deploy with no real data). It's isolated in one component
(`src/components/demo-access.tsx`) for trivial removal, with a defense-in-depth
early-return so it can never render when disabled.

**Reasoning:** Partners need to understand and *try* the platform, which means
showing demo credentials — but those, and any internal detail that aids an
attacker, must never reach a real production site. Fencing the demo into one
component makes removal a one-step pre-production gate; keeping the explainer copy
to high-level posture (DB-level tenant isolation, server-side permission re-checks,
secrets in env only, redacted logging) communicates credibility without leaking
how to attack it. The raw permission-catalog dump from the dev health check is
replaced by a reachability-only "systems operational" pill (HEAD/count, no data).

**Pre-production gate:** the env flag makes the demo safe-by-default, but before a
real launch, also remove the demo-access component and revisit the page as real
marketing — alongside the other deferred pre-production items (HIBP, onboarding
flow). See `README.md`.

---

## 24. Bound User Input at the DB Layer (CHECK Constraints)

**Decision:** Cap the length and forbid empty/whitespace-only values for all
user-supplied text (`messages.content` ≤ 4000; `organizations.name`, `roles.name`,
`users.display_name` ≤ 200) with Postgres **CHECK constraints** (migration
`20260610000002`), rather than relying on UI `maxLength` or server-action
validation.

**Reasoning:** The boundary must hold for *every* caller, not just the browser.
The chat composer posts **directly** to PostgREST via the authenticated client —
there is no server action in that path — so a client that ignores the UI can send
arbitrarily large or empty bodies; RLS permits the write (valid member, correct
`sender_id`), so only a DB constraint can stop it. The same principle applies to
the names written by the privileged (service-role) create paths. Enforcing in the
database makes the rule independent of which code path (or key) performs the write.
The raw length is capped (not the trimmed length) because a trimmed-only cap still
allows whitespace-padding storage abuse; "non-empty" uses `~ '[^[:space:]]'` rather
than single-arg `btrim` (which strips only spaces, missing tab/newline-only input).
This closes security-review findings **M1** (unbounded input) and **L2** (empty
messages). Verified service-side, 14/14, with all prior isolation harnesses green.

---

## 25. Mobile App — Expo + Expo Router, Sharing the Same Packages

**Decision:** `apps/mobile` is an Expo (SDK 54) + Expo Router + TypeScript app in
the same monorepo, consuming the existing `@platform/*` packages rather than
duplicating them. SDK 54 (not the newer npm-`latest` 56) is pinned deliberately:
modern Expo Go runs a single SDK, and the public store build currently supports
SDK 54 (`expoGoSdkVersion` from Expo's versions API) — so 54 is the newest SDK
that runs in stock Expo Go without a custom dev build. Bump it when Expo Go does. Metro is given the canonical monorepo config (`watchFolders` =
repo root, `nodeModulesPaths` = app then root). Client env uses Expo's
`EXPO_PUBLIC_` prefix; the secret key is never shipped to the client (same rule
as web). A new framework-agnostic `createNativeDbClient` was added to
`@platform/db` (plain `supabase-js`, no `@supabase/ssr` — its `document`/cookie
storage doesn't exist in React Native). It now accepts an optional `storage`
adapter: when one is passed (mobile passes **AsyncStorage**), session
persistence and `autoRefreshToken` turn on automatically; with no adapter it
stays stateless (the health-check path). This is what lets mobile "stay logged
in across app restarts" — on launch `getSession()` rehydrates from AsyncStorage.
Mobile login (STEP 2) reuses the same `@platform/auth` `signIn`/`signOut`/
`getUserOrganizations` as web; only the client transport differs (AsyncStorage
on mobile vs. `@supabase/ssr` cookies on web). Token auto-refresh is gated on
`AppState` foreground, per Supabase's RN guidance.

**Transitive-version pinning (pnpm).** Downgrading the SDK left a stale
`@expo/metro-runtime@56` in the tree (pnpm `auto-install-peers` had grabbed the
newest to satisfy expo-router's peer). SDK-54 `expo-router` imports
`@expo/metro-runtime/error-overlay` — a subpath only the SDK-54 build (`6.1.2`)
exposes — so the **dev** bundle failed to resolve it (production export silently
passed because error-overlay is dev-only, `NODE_ENV !== 'production'`). A root
`pnpm.overrides` alone did NOT fix it (overrides don't reliably constrain
auto-installed peers), so `@expo/metro-runtime` is now both an explicit
`apps/mobile` dependency (`~6.1.2`) and pinned to `6.1.2` via `pnpm.overrides`.
Lesson: verify the **dev** bundle (the Metro dev-server path Expo Go actually
loads), not just `expo export`.

**Reasoning:** The shared packages are deliberately framework-agnostic and
React-free (decision #12/#13), so mobile reuses identity, data, and i18n logic
unchanged — the payoff of the monorepo philosophy. Because no shared package
pulls React, the classic Expo-monorepo "duplicate React" hazard doesn't apply
here (only the app depends on `react`/`react-native`). STEP 1 is intentionally a
single Supabase health-check screen proving the app runs, resolves the shared
packages through Metro, and reaches Supabase — verified with both a production
`expo export` and the Expo Go dev bundle. Screens/navigation/auth come in later,
deliberate steps.

---

## 26. Authenticated Admin API Endpoints for Mobile (Bearer Token, Re-check-then-Admin-Client)

**Decision:** Privileged operations that the mobile app needs but that require the
secret key — **add a user to an org** and **create an org + first admin** — are
exposed as **authenticated POST route handlers in `apps/web`**
(`/api/admin/members`, `/api/admin/organizations`), not as new mobile-side code.
Mobile has no server and must never hold the secret key, so it sends its Supabase
**access token** as `Authorization: Bearer <token>`; the handler validates the
token server-side (`auth.getUser(token)`), builds a **user-scoped (RLS) client**
from it (`@platform/db` `createTokenDbClient`), and runs the **same
authorize-then-act** flow as the web server actions. That flow now lives in one
shared place — `apps/web/src/lib/admin/{add-member,create-organization}.ts` —
called by **both** the existing server actions and the new route handlers (zero
duplication of the privileged path). The authorization re-check runs on the
RLS-scoped client **first** (`members.manage` in the target org for add-member;
`isPlatformOwner` for create-org), and only then is the `server-only` admin
client constructed — unchanged from #16/#17.

**Reasoning:** API routes in `apps/web` (rather than Supabase Edge Functions) let
us **reuse `@platform/auth` and the `server-only` admin module verbatim**, keep a
**single deploy and secrets surface** (one place holds `SUPABASE_SECRET_KEY`), and
run the monorepo packages **natively** (no separate Deno bundle / duplicated
logic). The Bearer-token model mirrors the web's cookie model: both produce an
RLS-scoped client on which the *same* permission check is the real boundary, so
tenant isolation is preserved — an Org A admin's token yields `members.manage =
false` for Org B and is rejected (403). Token validation failures are **401**,
permission/owner failures **403** (distinct), bad input **400**, and every
response is a **translated i18n key** (`{ error: '<key>' }`), never a raw message;
logs carry **identifiers only** (userId/orgId) through `@platform/observability`'s
redaction. The new-user/first-admin passwords keep the #16 `NODE_ENV` gate (dev
`123456`; production random + never disclosed). The `/api` path is excluded from
the next-intl proxy matcher, so the handlers aren't locale-rewritten.

**Verified** (14/14, scripted against the running dev server, `scripts/verify-admin-api.mjs`):
no/garbage token → 401; member without `members.manage` → 403 (no user created);
Org A admin → Org B → 403 (tenant isolation, no user created); Org A admin → Org A
→ 200 with membership+role provisioned; duplicate email → 409 with rollback intact
(no half-provisioned user); non-owner create-org → 403; owner create-org → 200 with
a functional first admin (can sign in); over-length names → 400 (and the DB CHECK
independently rejects with `23514`); non-POST → 405. The secret key remains absent
from the client bundle (`.next/static`), while the publishable key is present
(grep sanity). Existing web server-action flows are unchanged — they now call the
same shared functions, exercised at runtime by the API tests, and the
members/platform pages still render (307 to login when unauthenticated).

**Mobile wiring (Part B) + the orgs-list GET.** The platform-owner screen needs
the all-orgs list, which RLS approach (b) keeps off the publishable client — so a
**GET** was added to `/api/admin/organizations` following the exact pattern:
Bearer → owner re-check on the token-scoped client (shared `listOrganizations`)
→ service client → return id/name/memberCount/createdAt (active only, soft
deletes excluded). Other methods still 405. Verified 3/3 (`--get-only`): no token
→ 401, non-owner → 403, owner → 200 with the seeded orgs.

The mobile client (`apps/mobile/lib/admin-api.ts`) reads its base URL from
`EXPO_PUBLIC_API_URL` (client env only — never the secret key) and sends the
session's access token as the Bearer. Its **error contract**: 401 → the session
is dead, so it signs out locally and routes to login; 403/400/409 → the returned
i18n key, translated in the **endpoint's namespace** (`members` for
`/api/admin/members`, `platform` for `/api/admin/organizations`); a network
failure → a generic `common.connectivity` message. Raw error text is never shown.
The mobile add-user (members screen) and create-org (platform screen) call these
endpoints; permission-aware UI hides the entry points (the server stays the
boundary), and the dev temp-password hint is gated by `__DEV__` to mirror the
server's `NODE_ENV` gate.

## 27. Cortex Super-App Core — A Thin, Contract-Bound Engine (additive package)

**Decision:** Introduce **Cortex**, a super-app platform that *hosts* tools, as a
**new isolated package** `@platform/cortex-core` — additive, touching no existing
code. It reuses the existing Supabase project (auth + RBAC schema) but lives in
its own package and its own tables. The core is a **thin shell with zero business
logic**: it exposes the shared contract types (`Ctx`, `AppManifest`, `Intent`,
`Listener`), an in-memory **registry**, a **data-layer** (`runIntent` — the one
door), and an in-process **event-bus** (`emit`). Built to the binding contract
`Cortex-SubApp-Standard.md` (§1 types, §6 DB standard, §7 data-layer). This
milestone is the **core only** — no sub-apps, no UI, no AI model calls.

**The one door.** `runIntent(intentName, input, ctx)` is the ONLY way anything
(the AI included) reads or writes tool data: resolve intent → **zod**-validate
input → enforce the manifest's permissions → run `handler(input, ctx)` → write
the mandatory `ai_log` audit row → **zod**-validate output. Handlers receive a
ready-made `ctx` (userId, orgId, instanceId) and never fetch identity themselves,
and never write SQL except through a db client they close over. The event-bus
persists each event to `events` before dispatching to registered listeners, so
the emitter is fully decoupled from listeners.

**Framework-agnostic db port.** Like `@platform/db`, the core depends on a tiny
`CortexDb` port (`insert(table, row)`) rather than on `@supabase/*` — the shell
supplies a `service_role`-backed adapter (shell writes bypass RLS); tests supply
an in-memory adapter. The lone new runtime dependency is **zod** (approved).

**Four shell tables (migration `20260714000001`, additive).** `app_definitions`
(the global tool catalog — no owner, authenticated-readable like `permissions`),
`app_instances` (an owned/placed instance — polymorphic `owner_id`, nullable
`org_id`), `events` (the bus log), `ai_log` (the audit trail). RLS follows
Standard §6's **SELECT** pattern — `owner_id = auth.uid()` OR member of `org_id`,
via the existing recursion-safe `private.auth_user_is_member_of` helper (§6's
"permitted, preferred deviation" over inline subqueries). §6's owner/manager
**WRITE** rule is explicitly scoped to *tool* tables; there are none yet, so
these shell tables get **no client write policies** — writes run server-side as
`service_role` through the data-layer, matching the repo's established
open-writes-one-reviewed-path-at-a-time convention (#11). Tool-table write
policies land with the first tool table in a later migration.

**Reasoning:** A super-app that must host many independently-shipped tools needs
a rigid, auditable contract at its center — one door for all data access (so
every AI/tool read/write is validated and logged in `ai_log`), and event/intent
indirection (so tools never reference each other). Keeping the core free of
business logic and isolated in its own package honors the monorepo philosophy and
makes each tool an independent unit. Reusing the existing membership helper for
RLS keeps Cortex's tenant isolation identical to the rest of the platform rather
than inventing a parallel mechanism.

**Status / sequencing:** Core engine + the four shell tables delivered.
`packages/cortex-core` typechecks under strict mode and its smoke demo passes
end-to-end (registry + runIntent + event-bus + `ai_log`/`events` writes,
in-memory). The migration file is **written but not yet applied** to the cloud
project (apply is a separate, reviewed step). Sub-apps, the generative
`app_records` table, tool tables (with §6 write policies), and any AI wiring are
deliberately deferred to later prompts.

---

## 28. Cortex Shell UI — A Separate Phone-First PWA App (additive)

**Decision:** Build the Cortex shell as a **new, isolated Next.js app**
`apps/cortex` (`@platform/cortex`), not as a route inside `apps/web`. It is
phone-first (centered on desktop), **RTL Hebrew** (`<html lang="he" dir="rtl">`),
and an installable **PWA**. This milestone is the **visual frame only** — no real
sub-apps, no AI/model calls: Home and Profile are empty shells, and the AI hero
button and urgency bell open empty-shell overlays.

**Why a separate app (not a route in `apps/web`).** The requirement is strict
isolation from existing web/mobile code, and a PWA needs app-root control
(manifest, service worker, viewport/theme, a single-purpose layout). Adding this
inside `apps/web` would entangle its `[locale]` layout, next-intl setup, and
root — and a service worker there would affect the landing/dashboard. A separate
app keeps the blast radius zero and lets Cortex evolve its own shell. Cost: its
own `package.json` (reusing the repo's existing `next`/`react`/Tailwind versions
— no new resolutions) and port (`3001`, so web on `3000` and Cortex can run
together).

**Design system as the single source of truth.** Per the Standard's "design &
language are consumed, not invented", the palette/radii/shadows/font live in
`@/design-system` (`src/design-system/tokens.ts`). `tokenStylesheet()` emits them
as `:root` CSS variables; `globals.css` maps Tailwind utilities onto those via
`@theme inline` — the exact pattern `@platform/config` uses for web theming.
Components use utilities (`bg-indigo`, `rounded-xl`, `shadow-soft`) and **never
hard-code colors**, so a token change reflows everywhere.

**Tab bar with AI as hero.** Five slots in RTL order — Home, כל הכלים (catalog),
**AI hero** (center), צ'אט (comms), Profile. The four corners are route links
(`/`, `/catalog`, `/comms`, `/profile`) with active state from `usePathname`; the
center AI is a larger, elevated button (it is not a route) that opens a bottom
sheet. The AI sheet's submit is a **stub** — a later prompt wires it to
`@platform/cortex-core`'s `runIntent` so the assistant acts through the one door.

**PWA hand-rolled, no library.** A static `manifest.webmanifest` plus a small
`sw.js` (network-first navigations, cache-first assets, app-shell precache),
registered client-side. Chosen over a build plugin to add zero dependencies and
keep the SW auditable. Because browsers restrict service workers to a **secure
context**, the registration no-ops over a plain-http LAN address (the app still
loads and installs); full offline needs `localhost` or https (a tunnel) — this is
a browser constraint, documented for the on-phone install flow. Icons are
placeholders (SVG) to be replaced with final PNG art pre-production.

**Reasoning:** Keeping the shell a thin, isolated, token-driven frame mirrors the
core's philosophy (#27): the shell hosts, it does not implement. Verified at
runtime — `dir="rtl" lang="he"`, all screens return 200, and the manifest/service
worker are served — in addition to typecheck, lint, and a production build.

**Status / sequencing:** Frame delivered. Deferred to later prompts: Home/Profile
content, wiring the AI sheet to `runIntent`, the tool catalog, and real
comms/notifications. No DB changes in this milestone.

---

## 29. Cortex Settings — Client i18n, Token-Set Themes, Cookie-Persisted, Versioned

**Decision:** Give the Cortex shell a Settings screen with three concerns —
**language** (he/en), **appearance** (light/dark themes), and a read-only **app
version** — using a **client-side typed i18n dictionary** and a **theme = token
set** mechanism, both **persisted in cookies** and read server-side for a
flash-free first paint. Additive to `apps/cortex` only.

**i18n: a typed client dictionary, not next-intl.** `apps/web` uses next-intl,
which is built around **locale-prefixed routing** and server message loading.
The Cortex shell is a single installable PWA where the user picks a language in
Settings and it persists locally, switching **live with no route change** — the
routing model doesn't fit. So Cortex uses a minimal `src/i18n/` layer: `he`/`en`
dictionaries, a `useI18n()` context exposing a **type-checked** `t("ns.key")`,
and `dir` that follows the language. It adds no dependency and keeps every UI
string out of components. (If a third locale or richer pluralization is ever
needed, this can graduate — but it isn't now.)

**Themes are alternate token sets, not new CSS.** Building on decision #28's
design-system, a theme is just a different set of `--ds-*` values. `themes`
holds `light` (default) and `dark`; `themeStylesheet()` emits each under
`[data-theme="…"]`, structural tokens stay on `:root`, and switching flips
`data-theme` on `<html>`. Because components only use token-driven utilities,
adding Midnight/Aurora/Parchment later is **one new entry in `themes`** with zero
component changes — the property the prompt asked for.

**Cookie persistence, read server-side.** Language and theme are stored in
cookies (not localStorage) and read in the root layout, so the very first server
paint already has the correct `lang`/`dir`/`data-theme` — no flash, no hydration
mismatch. This mirrors the web app's theming approach (#12) and is the "saved on
this device" behavior. Consequence: the shell routes are now server-rendered on
demand (reading cookies opts out of static prerender) — appropriate for an app
shell.

**Single-source version + a standing bump rule.** The app version lives in ONE
place — `apps/cortex/package.json`'s `version` — and the UI reads it via
`@/lib/version` (`APP_VERSION`), never hard-coding it twice. Adopted as a
**standing rule for all Cortex work**: bump `package.json` (semver) at the end of
every unit of work that ends in a commit — patch for fixes, minor for a new
feature/tool, major only at a real user release. This Settings feature bumped
Cortex **0.1.0 → 0.2.0**, shown in Settings as "גרסה 0.2.0".

**Reasoning:** Keeping i18n and theming as thin, client-persisted, token-driven
layers matches the shell's "frame, not logic" role (#27/#28) and the design-
system-consumes-not-invents principle. Choosing a typed dictionary over next-intl
avoids restructuring the app around locale routes for a preference that is really
a toggle. Verified at runtime: `lang`/`dir` and copy switch he↔en, dark theme
applies via `data-theme`, and Settings shows the single-sourced version — plus
typecheck, lint, and a production build.

**Status / sequencing:** Delivered. No DB changes, no sub-apps, no AI calls. More
themes and localized metadata can follow additively.

---

## 30. Cortex Inventory — the First Sub-App (reference tool)

**Decision:** Build **Inventory** as the first real Cortex tool and the reference
implementation every future tool copies, following `docs/Cortex-SubApp-Standard.md`
exactly: the §2 file template (`manifest.ts`, `intents.ts`, `schema.sql`,
`logic.ts`, `events.ts`, `views/`, `i18n/`), the manifest/intents/events formats,
the §6 three-mandatory-fields + RLS, and the §7 one-door data-layer. Additive to
`apps/cortex` + `@platform/cortex-core`; touches no existing web/mobile/chat/auth
code. A thin-but-complete vertical slice that exercises the whole mechanism on
minimal content — not a full inventory product.

**The one door, everywhere.** The three intents (`inventory.query_stock`,
`inventory.update_quantity`, `inventory.add_product`) are zod-validated in and
out and run only through `runIntent`, which writes the mandatory `ai_log` audit
row. Handlers contain **zero SQL** — they delegate to `logic.ts`, the only place
that touches the provided db client or emits events. `update_quantity` emits
`inventory.updated` and, when the new quantity drops below the reorder threshold,
`inventory.low {product, quantity, threshold}` — persisted to `events` before any
listener runs. There are no listeners yet; the emitting tool is fully decoupled
from whoever will later react (tasks, finance, notifications).

**Core additions (additive).** `@platform/cortex-core` gained the `defineIntent`
/ `defineListener` authoring helpers the standard's §4/§5 use, a `listApps()` for
the shell to enumerate registered tools, and `select`/`update` on the `CortexDb`
port (the core itself still only `insert`s; tool logic reads/updates its own
table through the same one client — never raw SQL).

**Real identity + in-memory backend (the fence has moved).** Cortex now
authenticates: `requireSession()` (`src/lib/session.ts`) resolves the signed-in
user and their active organization through the RLS-scoped client, and EVERY page
calls it itself — not a layout, not the proxy, because a guard that runs once and
is then trusted is no guard. `Ctx` is built from that session by `buildCtx`, and
identity reaches client views as props (never a React context, which would be
somewhere it could be read without a guard having run). No hard-coded context
remains. `instanceId` stays null — audit metadata only, until installed-apps
moves off localStorage. What is still fenced is the DATA backend: the runtime
uses the in-memory `CortexDb` (the SAME
port a Supabase adapter will implement), so `runIntent`/`emit`/`ai_log`/`events`
all exercise the real mechanism. The **schema migration is written but not
applied** (`20260714000002_inventory_items.sql`); the owner runs `db push`.

**RLS write policy — deferred, consistent with #27/#11.** `inventory_items`
carries the three mandatory fields, indexes on `(instance_id)`/`(org_id)`, and a
SELECT policy (`owner_id = auth.uid()` OR `auth_user_is_member_of(org_id)`). §6's
`role in ('owner','manager')` write policy is **not expressible** in this repo —
`memberships` has no `role` column (roles live in `roles`/`membership_roles` with
`is_admin`) — so, matching the established convention, there is **no client write
policy**; tool writes go through the data-layer as `service_role` until Cortex
auth and a reviewed permission-checked write policy land.

**Design & language consumed, not invented.** Both views (`DashboardCard`,
`FullScreen`) are built only from design-system token utilities (amber accent
from the palette) and i18n `t()` keys — zero hard-coded colors or text. The
tool ships `i18n/he.json` + `en.json`, merged into the central typed dictionary
under the `inventory` namespace (§8). Home renders pinned tools from the registry
+ a `TOOL_VIEWS` map: the tool shows as a tab + dashboard card and opens a full
screen at `/tools/inventory`.

**Reasoning:** Proving the entire contract on one small tool establishes the
copy-paste pattern and validates that the platform's promise — uniform AI access,
audited writes, decoupled events, tenant-isolated tables — actually holds. Doing
it in-memory behind the real `CortexDb` port keeps it runnable pre-auth while the
migration encodes the real DB standard for when auth arrives.

**Verified:** the §9 checklist; an acceptance smoke
(`pnpm --filter @platform/cortex smoke:inventory`) proving add → update-below-
threshold → an `inventory.low` row in `events` + `ai_log` audit rows via
`runIntent`; typecheck + lint + build; and the routes render he/en. Cortex version
bumped **0.2.0 → 0.3.0** (new feature) per #29, shown in Settings.

**Status / sequencing:** Delivered, and auth has since landed (login +
`requireSession()` + per-page guards; `Ctx` from the real session). No second
tool, no listeners yet, and the backend is still the in-memory `CortexDb`. Next:
swap that for a Supabase-backed adapter, wire the AI sheet to `runIntent`, then a
second tool + the first cross-tool `inventory.low` listener.

---

## 31. Candidate Portal — Isolated End-User Provisioning

**Decision:** Provisioning an end-user who is NOT an org member (a candidate given
a login to answer a questionnaire) is a fixed pipeline in
`apps/cortex/src/tools/candidates/invite-core.ts` — framework-free, so the exact
function runs both behind the `candidates.invite` intent and in the verification
harness. The order IS the design. (a) Read the parent-side record through the
RLS client — the candidates permission gate authorizes it for free. (b) If the
record is already linked, re-issue a link ONLY and stop — invite is **idempotent**
("invite" and "resend" are one action). Otherwise: (c) `createChildOrgWithMember`
(`@platform/auth`) mints an isolated **child org** plus a login **user** under it
with a random, never-disclosed password; (d) **materialize** the end-user's rows
(the questionnaire snapshot) in THEIR child org, owned by THEIR user; (d.5)
**install** their tool by inserting one `app_instances` row (definition resolved by
key; a missing seed is a hard error → compensate); (e) THE COMMIT POINT, last on
purpose — write the link column (`candidates.candidate_user_id`) on the parent-side
record; (f) mint OUR OWN recovery link from `generateLink`'s `hashed_token`, never
GoTrue's `action_link`. **Compensation is org-then-user:** on any failure delete
the child org FIRST (its `org_id ON DELETE CASCADE` clears the answers and the
install), THEN the auth user — because `candidate_answers.owner_id → public.users`
is `NO ACTION`, so a user-first delete would be blocked. A failed invite never
leaves an orphan org / user / rows / install.

**Geography is the security.** The end-user's rows live in the child org (migration
`20260727000001`); a recruiter in the PARENT reads and writes them by DOWNWARD tree
inheritance (a member of an ancestor is a member of any descendant's tree), a
sibling child org sees nothing (inheritance only flows down), and losing membership
loses access. There are **no bespoke candidate policies** — the ordinary org-tree
`auth_user_can_read` / `can_write` say exactly the right thing purely because of
WHERE the rows sit. `question_text` is a denormalized snapshot (the question bank
lives in tool code) so re-wording it later never rewrites what a candidate was asked.

**The door.** The self-built link is
`/confirm?token_hash=…&type=recovery&next=<encoded onward target>`, and the onward
target nests one hop: `next=/set-password?next=/tools/questionnaire`. `/confirm`
(a route handler) exchanges the hash via `verifyOtp` — the SSR client writes the
session cookies as a side effect — then redirects to `next` (default
`/set-password`). `/set-password` guards on `getCurrentUser`, NOT `requireSession`
(which would bounce an org-less recovering user to `/no-organization`), then either
sets the password or **skips** (the session is already live, so skip keeps the temp
password and just navigates on) and redirects to its own `next`. Both hops sanitise
through the single `apps/cortex/src/lib/safe-next.ts` `safeRelativePath(raw,
fallback)` — a same-origin relative path only (query strings allowed; `//` and
`/\` off-site tricks rejected) — never trusting a URL param or a form field.

**Known deliberate gaps.** `candidate_answers` is gated by org-tree membership
alone, NOT the `candidates.access` permission that fences the `candidates` table —
so any parent-tree member can currently read answers; this closes when a real
non-admin recruiter role lands and the check is composed on. Recovery links expire
~1h (GoTrue `otp_expiry`); the idempotent resend covers a stale one. Email delivery
is manual until SMTP is wired — `generateLink` returns the link in the response and
the recruiter copies+sends it from the card.

**Template, don't copy.** This shape — isolated child org + user, rows in their
own org, tool installed, the parent-side link written LAST, a self-built recovery
door — is the reference for every future OUTSIDER persona (e.g. clients). When the
second one lands, **extract** the shared mechanism; don't fork `invite-core.ts`.

## 32. Persona Placement — Members vs. Child Orgs

**Decision:** Every provisioned person answers one question — insider or outsider.
An EMPLOYEE is an insider: a member of the business org itself. Their isolation
rides the two existing axes, no third mechanism. Per-role tool gating
(`auth_user_has_permission` / the `*.access` keys) decides which tools they can
enter; born-private rows (`auth_user_can_read`, owner-or-tree-admin) decide which
rows they see inside those tools. A CANDIDATE — and future clients — is an
outsider: a child org per person, where the isolation IS the org boundary itself
(#31). The persona picks the boundary; the boundary is never bespoke.

**Consequence for provisioning.** The generic core extracted from `invite-core`
must take the org step as a **strategy parameter** — "create child org" for an
outsider vs. "join existing org" for an insider (`createUser` → `addMemberToOrg`,
with simpler compensation because there is no org to delete). The door, the link
building, and the idempotency guard are shared across both; only the org step
differs.

**Why it splits here.** An employee must appear in staff, receive a role, and
report INTO the business org — the manager's team table reads same-org rows, so an
employee outside the org is invisible to their own manager. A candidate must never
be a member: their whole point is a fenced org of one. Same pipeline, opposite
placement.

---

## 33. Migrations Run From GitHub, Manually, Dry-Run First

**Decision:** Supabase migrations are applied by a `workflow_dispatch`-only
GitHub Action (`db-migrations.yml`). It dry-runs by default and applies only when
`apply` is ticked. The job runs in the `production` GitHub Environment, whose
required reviewer is the repo owner. Credentials are environment secrets, released
only after that approval.

**Reasoning:** Development moves to GitHub and cloud Claude Code sessions with
more than one maintainer, so applying migrations can't depend on one person's
laptop and its local `.env`. Keeping it manual, and not run on merge, means a
schema change is always a deliberate step: the dry run shows exactly what is
pending first. The environment gate means any collaborator can prepare and
trigger a run, but production changes only with a reviewer's approval. Repository
secrets would not do this: any workflow pushed on a branch could read them.
(Who the reviewers are changed in #39.)

---

## 34. Cortex Is the Product — Legacy Web/Mobile Removed

**Decision:** The repo now holds a single app, `apps/cortex`, and only the
packages it uses (`cortex-core`, `auth`, `db`, `config`). `apps/web`,
`apps/mobile`, `packages/{core,ui,i18n,observability}`, FEATURES.md and the
web-only verification scripts were deleted. The database schema is untouched,
because Cortex runs on the same RBAC/RLS tables. The last commit with the old
apps is `4e356f2`.

**Reasoning:** All active work is Cortex. Keeping two dormant apps doubled CI
and lint/typecheck surface, confused new sessions about what "the app" is, and
dragged in conflicting dependencies (Expo's `@types/react` broke the Cortex
typecheck in CI). Git history keeps everything recoverable.

---

## 35. The Profile Shows, the Tool Manages

**Decision:** The profile screen holds no business data of its own. What it
shows about a person in the active org comes from where that data is managed:
"owner" from org admin status, shift positions from the shifts tool's own read
intent (`shifts.list_my_positions`, via `runIntent`), never a direct read of a
tool's tables. Later sections (a supplier's catalog, an employee's hours) follow
the same shape. The only profile write is the user's own name, gated in the
database by a column grant plus an own-row policy (`20261020000001`).

**Reasoning:** One source of truth per fact. If the profile stored roles or a
catalog, it would drift from the tool that manages them, and the Standard
already forbids reading another tool's tables directly.

---

## 36. Profile Photos: Private Bucket, Signed URLs, One Object per User

**Decision:** Profile photos live in a private Supabase Storage bucket,
`avatars`, one object per user at `<user id>/avatar`. Storage policies let a
user write only their own folder and read their own photo plus those of people
they share an active org with. `public.users.avatar_path` stores the path (not a
URL), with a CHECK that pins it to the row's own folder. Pages sign a
short-lived URL per view. The browser shrinks the image before upload.

**Reasoning:** A public bucket would hand out permanent links anyone can
forward. The read rule matches the existing `users` read policy, so who can see
your photo is who can already see your name.

## 37. Business Cards: Personal, Public by Link, Read Through One Function

**Decision:** A business card belongs to a person, not an organization:
`public.business_cards` has `owner_id` and no `org_id`/`visibility`, so it is
not a Cortex tool table. It is owner-only through RLS with column-limited
insert and update; the slug in its public link is a random 16-hex code that only
the database default sets. The public page `/c/<slug>` grants anon NOTHING on the
table and reads through one security-definer function,
`get_public_business_card(slug)`, which returns one card's display fields and
never its id or owner. Card images live in a separate public-read bucket,
`card-images`, under the card id, writable only into a card you own. QR codes use
two theme-independent tokens (`code-ink` / `code-paper`) so they stay
dark-on-light.

**Reasoning:** A person's card goes with them across orgs (a waiter who is also
an artist). A direct anon SELECT on the table would let anyone holding the public
key list every card and phone number; a by-slug function gives the page exactly
one card. The private profile-photo bucket stays private; a card image is public
by design.

## 38. A Shopping List Is a Small Root Organization

**Decision (Moti):** Every shopping list lives in its OWN root organization (no
`parent_id`), created with `createOrganizationForCurrentUser` (`@platform/auth`),
one list per org (`shopping_lists_org_id_key`, migration `20261028000001`).
Sharing a list (stage 2) means adding a membership to that org; no list row
changes. NOT a child org as in the candidates invite flow (#31): a child org is
read by its parent's members, so the owner's workplace would see their home list.
The org's name is `<list name> · <6 random chars>`, to pass the per-user
duplicate-name guard; the user sees the list name stored in `shopping_lists`.

**Reasoning:** The access model is locked: org-tree membership blocks every read
and write, and a record grant can only name someone already in the tree, so a
list shared with people outside the owner's orgs cannot sit in any of them. Born
in its own org from stage 1, a list never has to move, which matters because
`org_id` and `visibility` are immutable.

---

## Future Considerations

- **When to split:** If a business domain grows large enough (100+ engineers), consider a multi-monorepo strategy where that domain gets its own repo.
- **Performance optimization:** As the monorepo grows, Turborepo's remote caching can be leveraged for CI/CD speedup.
- **API versioning:** Core business logic should be versioned when breaking changes occur to avoid cascading updates.

---

## 39. shivi586 Leads Day-to-Day: Merges, Migrations and Settings

**Decision (Moti):** shivi586 is the lead maintainer. They merge PRs to `main`,
approve `production` migration runs (a required reviewer next to the owner) and
may change repo settings. `main` needs a PR and the green `Lint · Typecheck ·
Build` check, not a human approval. This replaces the owner-only rule of #33 and
the old CLAUDE.md.

**Reasoning:** The owner has stepped back and shivi586 does most of the work, so
waiting on the owner for every merge and migration only blocked progress. The PR
+ CI gate and the manual, dry-run-first migration workflow keep the safety that
does not depend on a person.

## 40. Shopping Reads Lists Across All of the User's Orgs

**Decision:** The shopping tool's main screen, "My lists", and its Home card read
every list the user can read — the lists of EVERY org they are a member of,
created or shared — by querying `shopping_lists` with NO org filter. A list
opens by its id (`?list=<id>`), without switching the active org; a new item
takes its LIST's org (the composite FK requires it) and deleting a list hides
the list's own org, never the active one. The locked read/write rules
(`auth_user_can_read` / `auth_user_can_write`, #11) are unchanged.

**Reasoning:** Every list is its own org (#38), so "only the active org" meant
one list at a time and an org switch (a full reload) to see another. The
active-org restriction was never security — it was the tool's own query filter;
RLS already returns exactly the rows of the user's orgs, so dropping the filter
widens nothing.

## 41. Shopping List Types Are Personal (No org_id)

**Decision:** A user's list types (name + colour) and "my type for this list"
are PERSONAL rows: `shopping_list_types` and `shopping_list_type_links`
(migration `20261123000001`) carry `owner_id` and no `org_id` / `visibility`,
owner-only RLS, anon revoked, column-limited writes — the business-card shape
(#37). A link points only at one of the user's own types (composite FK) and only
at a list they can read. Two people sharing a list each see it in their own type
and colour. The colour is stored as an accent TOKEN NAME (amber, green…), never a
colour value; the app maps names to classes and falls back to neutral.

**Reasoning:** A type groups lists from many orgs (#40), so no single org can own
it; and a shared list must not impose one person's categories on another.
Storing token names keeps theming in the design system and lets the palette grow
without a migration. The screens treat the types as optional: until the
migration is applied they show the lists without types instead of failing.

## 42. Staff First-Login Links Only for Accounts the Manager Created

**Decision:** When the staff tool's add CREATES an account (it did not exist
before, its only membership is this org, never signed in), it stamps
`app_metadata.cortex_pending_password_org = <org>` (service role only). While
that flag is set, a manager with `members.manage` in that same active org can get
a one-time login link for the employee (only if they have no other membership and
no admin role), and every app entry sends the employee to a mandatory
`/set-password`. Choosing a password clears the flag first, then voids any
outstanding link, then sets the password; the flag is never restored (a restore
could race a parallel save). A second flag, `cortex_must_set_password`, is
cleared only after a save succeeds and is what forces `/set-password`, so a
rejected password keeps the employee there;
after that no link can be minted. The link is a recovery OTP wrapped in our `/join` page, which redeems it
only on a button tap (POST), and never while someone else is signed in there.

**Reasoning:** A login link is a password reset, so it must only exist for an
account the manager's own add created and nobody has claimed yet; a flag the user
cannot write is exact where "never signed in" and time windows were guesses.
`members.manage` is not admin, so a link to a new admin would be an escalation.
The tap-to-continue page stops chat-app link previews from using up the single-use token.

## 43. One Password Rule, Checked in the Form and on the Server

**Decision:** The password rule (≥8 characters, an uppercase and a lowercase
English letter, a digit, and at most 72 bytes — the bcrypt limit, shown in the
checklist only when exceeded) lives in one pure module — since #44
`packages/auth/src/password-policy.ts`, re-exported by `apps/cortex/src/lib/password-rules.ts`.
Every form that sets a password shows it as a live checklist and gates its
submit on it, and every server action that sets a password re-checks it before
calling Supabase. Generated temp passwords are made policy-compliant with the
same module.

**Reasoning:** It mirrors the Supabase project policy, so users see the rule
before GoTrue refuses them, with one message on every screen; one definition
means the form, the server and the policy can't drift apart.

## 44. Auth Security: Candidate Link Gate, Link Redaction, `created`, One Rule in the Seam

**Decision:** A candidate portal account gets the same two "no password yet"
flags as a staff account (#42) when the invite provisions it; the recruiter's
"send again" mints a link only while the links flag is set and the account's only
membership is the child org it names, re-reads the flag after the mint, and mints
for the linked account's own email, never the candidate record's editable one,
and only for an account bound to that very record (`cortex_candidate_record`,
written by the service role at provisioning — `candidate_user_id` itself is
recruiter-writable, so it proves nothing).
The data-layer replaces the values of an intent's `redactInLog` keys with
`[redacted]` in the `ai_log` row (staff and candidate login links).
`addMemberToOrg` returns `created`, and the staff tool flags an account only when
it is true. The password rule moved to `@platform/auth` and the signup seam uses it,
mapping GoTrue's `weak_password` to the same "too weak" key.

**Reasoning:** A login link is a password reset, so it must stop once the owner
has a password, must go only to the account's real address, and must not sit in a
long-lived log; deciding "created" from the path that ran removes a check-then-act
race, and one rule in the seam means no screen can accept what another refuses.

## 45. The Database Backs the Link Rules (Password Trigger, candidate_user_id Guard)

**Decision:** A `BEFORE UPDATE` trigger on `auth.users` drops the two "no password
yet" flags whenever `encrypted_password` changes, by any path (migration
`20261208000001`). A guard on `public.candidates` lets API roles set
`candidate_user_id` only from NULL to the account bound to that row
(`cortex_candidate_record`), never re-point or clear it (`20261208000002`). Old
login links in `ai_log` are redacted once (`20261208000003`). The remaining
`@platform/auth` provisioning seams use the platform password rule.

**Reasoning:** A signed-in user can change their password straight against
GoTrue, so only the database sees every password change; and a column the app
trusts for a privileged action must not be writable by the very role it protects
against.

---

## 46. Platform Admin Screen: Owner Check First, Service Reads After, Staff Link Rule

**Decision:** The "ניהול מערכת" screen (`/profile/admin`) is for platform owners
only (`platform_admins`, via the `auth_user_is_platform_owner` RPC on the
caller's own client). The check runs on the server inside the same function that
reads the data, before the service client reads anything; anyone else gets the
ordinary 404. Its one write, a first-login link, reuses the staff tool's gates
2–5 and mint unchanged (gate 1 becomes "platform owner"; candidate accounts are
left to the recruiter's flow), and every attempt is written to `ai_log` (in the
actor's active org, without the link), before the mint for an eligible target.

**Reasoning:** This follows approach (b) of the platform-owner migration: cross-org
power lives only in server code behind an app check, with no RLS widened. Sharing
the staff rule means there is one definition of "this account may still get a
link", and a 404 does not confirm the screen exists.

---

## 47. A Staff Member's Phone Lives in `app_metadata`, Written Once at Creation

**Decision:** The optional Israeli mobile a manager types when adding an employee
is normalized (`9725XXXXXXXX`) and stored as `app_metadata.cortex_staff_phone`,
by the service role, only on an account the add just created (in the same write
as the #42 flags). It is used only to point the WhatsApp link at that number.
Bulk add reuses the single add intent row by row. There is no bulk write.

**Reasoning:** This needs no migration. Only the server can write the value, and an
existing account the manager merely linked is never touched. Going through the
same intent keeps one set of checks and permissions for one employee or twenty.

---

## 48. An Employee Without Email Gets an Internal Address Built From the Phone

**Decision:** When a manager adds an employee with a phone and no email, the
account's email is `<9725XXXXXXXX>@staff.binael.co` (`lib/staff-email.ts`). The
login field takes "phone or email" and turns a phone into that address; no screen
shows the address (the phone is shown instead). The add refuses a phone whose
address already exists (it never links an existing account by phone), and the app
refuses the domain at signup, in the add form and in the candidate invite.
"Forgot password" with a phone sends nothing and says to contact the manager
(the same line for every number). A FORGOTTEN password is recovered by the
manager: the staff screen shows "send a password reset link" for an internal-address
account that belongs to THIS business only (removed memberships count), is not an
admin (nor a platform owner) and has already set a password. It is the same
one-time link as #42 (same intent, gates 1–3 and 5; gate 4 accepts "internal
address" instead of the first-login flag). After the mint every gate runs again,
and the account gets `cortex_must_set_password`, so the link can only end in a
new password (never a silent way into the account). The `ai_log` row records
`reset: true` but never the link. An account with a real email gets no reset
button — it has "forgot password". Signing out asks first; the phone-only wording
says a forgotten password needs a link from the manager. Nothing signs a user out
on a timer: the app has no idle/timebox logic, and Supabase's session timebox and
inactivity timeout are off in `config.toml` (the hosted project must match, in
the dashboard).

**Reasoning:** Supabase accounts need an email or an SMS-backed phone identity; an
address derived from the phone needs no SMS provider, no migration and no
`packages` change, and the existing first-login link (#42) works unchanged. One
phone maps to one address, and emails are unique, so two employees can never share
one; refusing an existing address means a squatted number can block an add but
can never hand someone else's account to a manager.

---

## 49. "Continue with Google" Links Google to the Account the Link Opened; Off by Default

**Decision:** On the forced set-password screen (the first-login link), a "המשך עם
Google" button links a Google identity to the signed-in account
(`linkIdentity`). The return route (`/google-linked`) exchanges the code, then
re-reads the account with the service client and, only if it has a Google
identity WITH THE ACCOUNT'S OWN EMAIL, clears the two first-login flags (a Google
identity for another email is unlinked at once — the manager also holds the link
and must not attach their own Google) and voids any outstanding link — the
same order as choosing a password (`lib/google-link-server.ts`). The login screen
gets "המשך עם Google" for signing in with a linked identity. Everything is hidden
unless `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=true`.

**Reasoning:** An employee who would rather not invent a password gets a sign-in
they already own, without a second account; the flags are the gate for manager
links, so they may only drop on a fact the server verified. A build-time switch
keeps the app byte-for-byte as before until Google and Supabase are configured.

---

## 50. Passkeys (Fingerprint / Face ID) Through Supabase's Beta API, Behind a Flag

**Decision:** Sign-in with a passkey uses Supabase Auth's beta passkey API
(`@supabase/auth-js` 2.108, `signInWithPasskey` / `registerPasskey` /
`auth.passkey.list|update|delete`). Everything is hidden unless
`NEXT_PUBLIC_PASSKEYS_ENABLED=true` (inlined at build time); with it unset no
component renders and no passkey request is made. When on: a "כניסה עם טביעת
אצבע" button under the login form, a one-time "add fingerprint sign-in?" card in
the shell (per user per device, only if the device has a built-in authenticator
and the user has no passkey yet), and a device list with delete in My account.
The password keeps working; a passkey sign-in lands on `/` and the page guards
apply as after a password login (forced set-password included). No migration:
Supabase stores the public keys. The beta client flag
(`auth.experimental.passkey`) is set in one place, `lib/passkeys.ts`, on the
shared browser client, because `createBrowserDbClient` takes no auth options and
`packages` is out of scope here. The clean follow-up is an optional option there.

**Reasoning:** Supabase's own passkeys keep the session model identical to a
password login (same cookies, same guards, same RLS), with no WebAuthn server
code of ours. The API is beta and may change, so the flag keeps production
unchanged until the project setting is on and the flow is tried on real phones.

---

## 51. Adding an Employee to Shifts Also Puts Shifts on Their Home Screen

**Decision:** Installed tools stay per user per org (`app_instances`). When a
manager adds members in the shifts tool (`shifts.add_employees`), every member
whose `shift_employees` insert succeeded on the manager's RLS client also gets
the shifts tool installed in that org, by the service client
(`tools/shifts/install-logic.ts`), with `ignoreDuplicates` on the existing unique
(owner, org, definition), so no duplicate. It is best-effort: a failed install
never undoes the add. An employee (not an org admin) with no tools sees "המנהל
עוד לא חיבר אותך לכלים — אפשר להוסיף כלים ב-+" on Home instead of the generic
empty state.

**Reasoning:** A new employee had an empty home screen and no hint why; being
added to a tool is the manager's decision to connect them, so it should show up
by itself. Gating on the RLS insert keeps the rule in the database (only who may
manage shifts, only members of this org); the service client is needed only
because `app_instances` has no client write policy. No migration, no `packages`
change.

---

## 52. One Floating Bar Component for the Tools

**Decision:** The tools' floating bottom bar is one component,
`apps/cortex/src/components/floating-bar/FloatingBar.tsx`. It is made of small
parts: `FloatingBar` (the pill, sticky or `docked`), `BarMenu` (☰ + menu),
`BarDivider`, `BarSegments` and `BarSearch`, with a per-tool `BarAccent`. The
menu closes on a tap outside or on Escape through a document listener, with the
shopping bar's keyboard handling. Shifts, staff, orders and training use it.
Their look is unchanged, and orders/training lose the old full-screen scrim that
could not close the menu. Shopping uses it too, at the `lg` size (44px
buttons). For that the component gained `BarIconButton` (plain / filled, lit
when its row is open), disabled ☰ and menu items, and the exported
`BAR_SURFACE` / `BAR_CAPSULE` chrome for rows opened next to the bar. Tasks uses
it too, in violet: its ☰ used to swap the segments on each tap; it is now a
regular menu ("סינון" / "תצוגה") whose items swap them. The tools without a bar
get one tool by tool.

**Reasoning:** Each tool had copied the bar, and the copies had drifted: two
ways of closing the menu, one of them broken by the bar's backdrop-blur. One
component makes the tools look and behave the same, and a fix lands everywhere
at once. Text comes in already translated, so the component knows no tool.

---

## 53. After Sign-In, Go Back to `next` — Sanitised by `lib/safe-next.ts` Only

**Decision:** `/login?next=<path>` brings the user back to `<path>` after a
password login (email or phone), signup, a fingerprint sign-in, and when an
already-signed-in user opens `/login?next=…`. Every `next` goes through
`safeRelativePath` in `lib/safe-next.ts` (via `readNext` in
`lib/post-auth-next.ts`); nothing else validates it. Unsafe or absent → `/`,
exactly as before. An account that has not chosen a password yet goes straight
to `/set-password?required=1&next=<path>` (requireSession's own redirect would
drop `next`), and that screen continues to `next` once a password is saved. The
fingerprint button lands on `/` as before, or, with a real `next`, on
`/login?next=…` so the login page's server guard makes that decision. The
Google button on the login screen passes `next` to `/google-linked`, which
already sanitises it and handles a "no password yet" account (#49); nothing else
in the Google flow changed. `safeRelativePath` also parses the value with
`new URL(raw, "http://x")`: it must stay on that origin and its normalised path
must not start with `//` (blocks `/..//evil.com`, `/%2e%2e//evil.com`). A
repeated `?next=` reaches the page as an array and falls back to `/`.
`requireSession()`, `proxy.ts` and `/join` are unchanged. No migration.

**Reasoning:** The coming invite links (`/i/<code>`) send a signed-out visitor
to `/login?next=/i/<code>`, and they must come back there. One sanitiser for
every hop means one place to harden against open redirects.

## 59. Confirm Your Email Within 7 Days — Our Own Key, Behind a Flag

(Numbered after #54–#58, which are in open PRs.)

**Decision:** Behind `NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED` (off unless exactly
"true" at build time; off → nothing is stamped, shown or enforced). A
SELF-SERVICE signup made while it is on is stamped
`app_metadata.cortex_email_confirm_since` (service role) and emailed a GoTrue
magic link (`signInWithOtp`, `shouldCreateUser: false`) whose template points at
`/confirm?token_hash=…&type=magiclink`. The user is in the app at once and sees a
reminder strip ("נשארו N ימים") linking to `/verify-email`; after 7 days
`requireSession()` holds them on `/verify-email` (resend, sign out) until they
open the link. `/confirm` clears the key on a magic-link verification. Every
account WITHOUT the key counts as confirmed — existing users, employees a
manager adds, candidates, a first Google sign-in — and an `@staff.binael.co`
address (#48) is never asked even with a key. GoTrue's own "Confirm email" is
not used: every account is created already confirmed (admin `createUser`
`email_confirm: true`), so turning it on in Supabase changes nothing here. No
migration.

**Reasoning:** Signing up must stay instant, yet a pilot should not collect
accounts whose address nobody owns. A key only on new self-signups can never
lock out an existing user, an employee or a Google user, and the flag lets it
ship dark.

## 58. A First Google Sign-In Gets a Personal Space; Google Always Asks Which Account

(Numbered after #54–#57, which are in open PRs.)

**Decision:** GoTrue creates the auth user on a first "המשך עם Google" with no
account behind it, but no profile and no organization — so the user was stuck
on "/no-organization". `/google-linked` now calls
`provisionNewAccountIfNeeded` (lib/google-provision-core.ts) after the existing
checks: for an account with NO membership rows at all (removed ones included —
a never-provisioned account) it writes the `users` profile (the Google name,
else the email's local part) and creates an org named after the user through
`createOrganizationForCurrentUser`, the user as Admin — the same result as a
regular signup (Model A). Anyone who ever belonged to an org is left alone, and
a second call does nothing. If it fails, the user is signed out and sent to
`/login?error=google`; the next Google sign-in retries. The Google button sends
`prompt=select_account` (sign-in and link), so Google always shows its account
chooser. No migration, no `packages` change.

**Reasoning:** Signing up with Google should land in the same place as signing
up with a password. Keying on "no membership ever" provisions exactly the new
accounts and can never add a stray org to an existing user or an employee.

## 62. Platform Admin Is a System Tool at `/tools/admin`

**Decision:** "ניהול מערכת" (#46) moves from `/profile/admin` to `/tools/admin`
and looks like a tool: a header, and the shared floating bar (#52) in blue —
☰ ("רענון הנתונים", which re-runs the server read with `router.refresh()`) ·
משתמשים · עסקים · 🔍. It is a SYSTEM tool: it is not in the tool registry, the
catalog ("+") or `app_instances`, so it can't be installed and never shows,
even locked, to anyone else. Platform owners get a chip in the tools row (last,
before "+", with no remove menu) and the existing profile row. The chip asks a
small server action (`amIPlatformOwnerAction`, the caller's own RPC) — decoration
only. The boundary is unchanged: the page calls `requireSession()` then
`loadPlatformOverview`, which checks the owner FIRST and 404s everyone else; the
login-link action re-checks per call. `/profile/admin` now checks the owner and
redirects only an owner; everyone else still gets 404. No migration.

**Reasoning:** The admin screen should feel like the other tools, but it must
never be discoverable by a regular user. Keeping it out of the registry and
catalog makes it invisible by construction, and the server check stays the one
real gate.

## 61. Platform Admin: Overview, Block / Unblock (a GoTrue Ban), Activity Log

**Decision:** The admin tool (#62) gains three things, with no migration. ☰
now holds "סקירה" (counts: users, businesses, new in the last 7 / 30 days,
signed in during the last 7 days, blocked), "יומן פעילות" (the last 100
`platform_admin.*` rows of `ai_log`: who did what to whom, refusals marked) and
"רענון הנתונים". Each user card gets "חסימה" / "שחרור חסימה" behind a
confirm. Blocking is a GoTrue ban through the service client
(`auth.admin.updateUserById(id, { ban_duration: "876000h" })`, lifted with
`"none"`): a banned user cannot sign in ("login.notPermitted"), and GoTrue
refuses its existing access and refresh tokens at once (checked: `getUser` →
"User is banned"), so `requireSession` sends it to `/login` on the next request.
Memberships and data are untouched. `setUserBlockedCore` re-checks the owner,
then refuses the caller themself and any `platform_admins` row (decided on the
server; the button is hidden for them too). Every attempt is audited as
`platform_admin.block_user` / `.unblock_user`, written BEFORE the ban (no audit
row → no change; a failed change writes a second row with the error).

**Reasoning:** A ban is exactly "this account may not sign in", is reversible,
and needs no new column or policy. Auditing first keeps the log complete, and
the self / owner refusals stop a platform from locking out its own admins.

## 63. Account Deletion Is a Request With 30 Days to Cancel; the Real Deletion Is Not Built Yet

**Decision:** "החשבון שלי" gets "מחיקת חשבון": a clear warning, the password
typed again (checked with a real sign-in, like the password change), then a
REQUEST — `app_metadata.cortex_deletion_requested_at = <ISO>`, written by the
service role (a user cannot write app_metadata), audited first
(`account.deletion_requested`). Nothing is removed: the user still signs in, sees
"החשבון שלך יימחק ב-…" and can press "ביטול המחיקה" (no password; clears the
key, audited `account.deletion_cancelled`). A manager of a business with other
members is told the business is NOT deleted and stays with them, and to appoint
another manager; shared lists / plans (one list = one org) are told apart. The
admin tool (#61) shows a "ממתין למחיקה" badge, a count and a list in "סקירה".
No migration.

The real deletion after 30 days is a PLAN, not code: a daily server job (service
role) picks accounts whose request is older than 30 days and, per account: (1)
re-checks the key is still set; (2) for every org where they are the ONLY active
member — soft-delete the org (its data goes with the existing org cascade / the
retention rules); (3) for an org with other members — remove only their
membership; if they were its only admin, hold the deletion and flag it in the
admin tool instead of leaving a business without a manager; (4) write an audit
row; (5) `auth.admin.deleteUser`. It needs its own decision and PR (job host,
retention, what happens to `owner_id` columns).

**Reasoning:** A mistaken or hijacked deletion must be undoable, and a business
must never lose its data or its only manager because one person left. Storing a
date, not deleting, makes the first step safe to ship on its own.

## 69. Changing the Email Goes Through GoTrue's Confirmed Email Change

**Decision:** "החשבון שלי" gets "שינוי אימייל": the new address and the
password (proven with a real sign-in, as for every account change), then
`auth.updateUser({ email }, { emailRedirectTo: <site>/confirm })`. GoTrue sends a
link to the NEW address (and, with "secure email change" on, to the old one as
well); the email changes only when it is confirmed. Until then the user signs in
with the old address and the screen shows the pending `new_email`. The link
lands on `/confirm` (type `email_change`), whose default `next` for that type is
`/profile/account?email=confirmed`. Not offered to an employee added by phone
(#48) — the section is hidden and the action refuses — and the internal staff
domain is never accepted as a new address. No migration.

**Setup outside the repo (Supabase dashboard, with the Resend SMTP):** the
"Change Email Address" template must build the link `/confirm` expects —
`{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email_change` — and the
site's `/confirm` must be an allowed Redirect URL (it already is for recovery).

**Reasoning:** The address is the sign-in identity; changing it without proof
of the new mailbox (and of the password) would let a typo or a borrowed phone
lock the owner out. GoTrue already implements the confirmed change.

---

**Sync (added with #60):** a confirmed change updates only `auth.users.email`, so
`lib/profile-email-sync.ts` copies the CONFIRMED address (read from GoTrue with the
service role; a pending `new_email` is never copied) to `public.users.email`, the
column an org admin reads via `get_org_member_contacts`. It runs in `/confirm`
after an `email_change` verification, and as a safety net on "My account" when it
opens with `?email=confirmed`. Idempotent, never throws.

## 64. Invite Links Live in the Database; the Role Guard Opens One Ticketed Door

(Numbered 54 when written, which clashed with "Platform Admin Is a System Tool",
now #62 — renumbered to 64; older notes in applied migrations still say #54.)

**Decision:** Invite links (`/i/<code>`) are a table, `invite_links`, that no
client can read or write (RLS on, no policies, every grant revoked). Five
SECURITY DEFINER functions are the only way in: `create_invite_link` (holder of
`members.manage` in that exact org; the org CREATED as kind `shopping_list`, and
also standalone — no parent and no orgs under it — as a second layer; the tool
installed there, a valid target, at most 10 open links per org),
`get_public_invite` (anon: list name, the inviter's
display name, valid or not; no ids, never an email; unknown and invalid codes
look the same), `join_invite_link` (one transaction, the link row locked; all
checks again, including standalone and tool still installed; membership or the
return of one who left with every old role wiped, the "Member" role, the tool
installed, the link marked used; a returning LAST admin is refused with
`invite_returning_last_admin` and nothing is saved), `revoke_invite_link` and
`remove_org_member` (never a manager, never yourself; also drops the removed
person's tool installs in that org). Checks of the caller use the existing
`auth_user_has_permission`; a small copy, `private.user_has_permission`, asks
only about ANOTHER person (the inviter, the person removed), kept on purpose so
the function every RLS rule calls is not changed (review of #41). The code is 32
characters from 24 random bytes, made in the database. Tools are allow-listed;
today only `shopping` (target = the list in that org). `mode` is `member`;
`guest` is reserved and refused. Migration `20261215000004`.

**What an org is** lives on the org: `organizations.kind` (`general` by default,
or `shopping_list`), set only when the org is created (`@platform/auth`
`createOrganizationForCurrentUser`, option `kind`; `shopping.create_list` passes
`shopping_list`). A trigger refuses ANY later change of kind, for every caller,
the service key and the table owner included, and nothing marks an existing org.
There is no backfill either: the live database was checked (read-only) before
this PR and holds no shopping list at all, so every existing org correctly
stays `general`, and every list org from now on is born `shopping_list`.
"Standalone" alone was not
enough: a restaurant with no branches looks standalone, and its manager could
install shopping, add a list and invite someone into the whole restaurant. The
same column is meant to hide list orgs in the org switcher later.

The role-escalation guard (20260717000003) gains ONE branch, (a3): an INSERT of
the org's non-admin, zero-permission role named "Member", on the caller's own
active membership, passes only if a ticket for exactly that row was written in
the same transaction. Tickets live in `private.invite_role_tickets` (no grants,
not even `service_role`); the only writer is `join_invite_link`, after every link
check passed. A ticket is deleted on use, and the function deletes any leftover.
Invite codes are kept out of `ai_log` by a BEFORE INSERT/UPDATE trigger that
walks every depth: any field whose name contains "code" is redacted, and
`/i/<code>`, its encoded form `%2Fi%2F<code>`, and any free-standing
32-character code-shaped string inside any string (broad on purpose). No fix of
stored rows: no real link exists yet, and rewriting audit rows would change real
data for good. Migration `20261215000005`.
The three migrations are `20261215000003`–`05` (renamed from `20261211…` so they
sort after the last applied migration), applied with the DB Migrations workflow.

**Reasoning:** The join must run as the newcomer, so every check sees the real
user, but a newcomer holds no role and the guard rightly refuses to let anyone
confer what they do not hold. A ticket that only the join function can write,
valid for one row in one transaction, opens the guard for exactly that case and
nothing else; and because the door only ever leads to a role with no permissions,
even a mistake in the join could give no more than plain membership. Doing the
whole join in one locked function makes "two people, one link" and "half a join"
impossible, which app code calling several APIs could not promise.

---

## 55. The "Whole Thing" Row Is Changed Only by Its Org's Manager, in the Database

**Decision:** In a tool whose main row IS the whole thing and lives in its own
small root org (a shopping list, a trip, a workout plan; #38), only a holder of
`members.manage` in that org may UPDATE or DELETE that row. The rule sits in the
row's RLS policies, next to `auth_user_can_write`
(`private.auth_user_has_permission(org_id, 'members.manage')`); admins pass
through `is_admin`, so the creator keeps every right. The rows inside it (items,
days, exercises) stay open to every member. This must be in place BEFORE a tool
turns on "invite". Shopping lists: migration `20261215000002`.
Known gap: `training`'s `workout_plans` (`20261028000003`) is still writable and
deletable by every member of the plan's org; close it the same way before plans
can be shared.

**Reasoning:** Until a second person can join, every member is the owner, so the
gap is invisible. The moment invite links exist, any invitee could rename or
delete the list for everyone. The app's owner-only checks are not enough, because
RLS is the boundary. `members.manage` is the codebase's existing meaning of
"manages this org" and the key the invite flow uses to create links. Unlike the
frozen `owner_id`, it can be handed over.

---

## 65. The Invite Page Joins Only on a Tap, With Identity Alone; the Joiner Stays in Their Space

(Numbered 56 when written, which clashed with "Account Deletion", now #63 —
renumbered to 65; an older note in an applied migration still says #56.)

**Decision:** `/i/<code>` (`app/(auth)/i/[code]`) is public and reads only
through `get_public_invite`. Rendering it NEVER joins; the join is a server
action behind "Continue" (a POST), so a chat app's preview bot cannot use a
link up (the `/join` rule). Every dead link (unknown, expired, used, revoked,
malformed) shows the same one line. The action checks identity with
`getCurrentUser` alone, not `requireSession()`, and is not an intent: a newcomer
who just signed up has no org, and `requireSession()` would send them to
`/no-organization`. It calls `join_invite_link` on the RLS client (the user's
own JWT), so the database checks the real joiner; the form sends only the code.
Because it does not go through `runIntent`, no `ai_log` row is written and the
code cannot reach the log (#64's trigger stays the second lock). On success the
list opens in place, in the shopping tool, which reads lists from every org
(#40), and a list is never made the active org. After a real join ("Continue";
never after "Already joined?", which writes nothing at all) the action reads the
joiner's own memberships under RLS, earliest first, and resolves the active org
exactly as `requireSession()` does (`ORG_COOKIE` if it names one of them, else
the earliest). The rule (`lib/join-space.ts`, `planJoinSpace`):
- active org is `general` → the cookie is left as it is; the tool is added there;
- active org is not `general` (a `shopping_list` cookie left by the first
  version of the join, which made the list active) and the joiner HAS a
  `general` org → back to their first `general` org: the cookie is cleared when
  that org is already the default (the earliest membership), else pointed at
  it; the tool is added there, never in a list;
- no `general` org at all → nothing is changed and nothing is installed; the
  list just opens (it is then the active org only because it is all they have).

"Added" is `installAppFor` (`lib/installed-apps-core.ts`, server-only — it
takes user and org as parameters, so it is never a server action): per person,
idempotent, so the list can be found again from the joiner's own space. The
whole step is best effort — the join already succeeded — but Next's own
redirect / notFound errors are re-thrown (`unstable_rethrow`) before anything
is logged.

A
dead link — unknown, cancelled, expired, used, or its inviter no longer
allowed to invite — gets ONE line, "no longer valid", on the page and on
"Continue" alike, so a non-member learns nothing about why (a member never sees
these refusals: `join_invite_link` lets a member through first). Only "you were
the last manager" and "cannot join this list right now" have their own lines.
The raw message is never shown, and the code is never logged. The page lives in `(auth)`, not
`(public)`, because it reads who is signed in.

"Already joined? Open the list" (offered only to a signed-in visitor of a link
that reads as dead) sends `mode=memberOnly`. The server then calls only
`open_invite_as_member` (migration `20261215000006`): READ-ONLY, it answers
where the link leads for an active member of its org and nothing else, so that
button can never join anyone or use a link up, even if the link is valid. It
checks exactly what `join_invite_link` checks before its "already a member"
answer: org alive, standalone, of kind `shopping_list`, tool installed, target
there.
Every non-member gets the one "no longer valid" line, whatever the reason
(cancelled, expired, used, inviter without the right, unknown).

Where the code can and cannot end up: the service worker (`public/sw.js`)
never caches `/i/…` or any address with a `next` (`/login?next=/i/<code>`,
`/set-password?…&next=…`), so no code sits in the device's offline cache. The
address IS written to Vercel's request logs (path and query of every request),
and the app cannot prevent that; the code's protection there is that it is
single-use and expires after 7 days, and those logs are visible only to the
project's members.

**An installed app that is already open.** On Android a link tapped in another
app (WhatsApp) goes to the installed app; when that app was already open, the
phone brought it forward without moving to the link, so the invite never showed.
The manifest asks for `launch_handler: { client_mode: "navigate-existing" }` (the
open app moves to the link). Not every phone honours it, so the invite message
also says: if the app opened without the invite, long-press the link → Open in
Chrome.

**Reasoning:** A link opened by a bot must not be spent, and a link meant for a
newcomer must work before they belong anywhere. Keeping every rule in the one
database function leaves the page with nothing to get wrong but wording. Joining
a friend's list must not move someone out of their own (or their business's)
space: the list is a thing they now see, not a place they now work in.

---

## 57. Sharing a List: the Server Takes a List, Never an Org

**Decision:** The shopping tool's sharing intents (`shopping.list_sharing`,
`create_invite`, `list_open_invites`, `revoke_invite`, `remove_member`,
`leave_list`) take a LIST id only (cancel takes a LINK id). The server reads the
list's `org_id` under RLS as the user (`share-core.ts`); a list they cannot read
has no org, and nothing runs. What blocks what:

- **Rename / delete a list.** Two locks, each enough alone. (1) The SERVER:
  `shopping.rename_list` and `shopping.delete_list` first run
  `requireListManager` — `members.manage` in the list's org, through
  `@platform/auth`'s `hasPermission`; it needs no new migration. (2) The
  DATABASE: #40's migration `20261215000002` (a separate PR, applied; not in this
  branch) makes the `shopping_lists` update / delete policies require
  `members.manage`, so a direct write by a plain member changes 0 rows. Until
  #40 is applied, (1) is the lock — and only for the app: **#40's migration
  must reach the database BEFORE any migration that lets people join
  (`20261215000004` onward)**, or a joined member could rename / delete a list
  by calling the database directly. `verify:shopping-share` runs this branch's
  migrations together with #40's (`scripts/local-pg-with-pr40.sh`) and proves
  both. Items stay writable by every member.
- **Invite / open links / cancel / remove** — the database functions, as the
  user: #41's `create_invite_link` (also refuses an org that is not a
  `shopping_list`) and `remove_org_member`; migration `20261215000007`'s
  `list_open_invite_links` (ids and times, never the code) and
  `revoke_invite_link_by_id` (unknown id and not-a-manager give the same
  refusal). All need `members.manage` in that org. Only the code of a NEW
  link is `redactInLog`; no other intent carries a code.
- **Leave** — `leave_list_org` (`20261215000007`): only a `shopping_list` org,
  only a member WITHOUT `members.manage`, and only while another member stays.
  It is allowed even when it is the person's only org (someone who came by a
  link). A manager is told to remove the others, then delete the list; the
  general `leaveOrganizationForCurrentUser` is not used (it refuses a last org).
- **The member list** — `get_org_member_names` (any active member; display
  name, manager or not, "me"; never an email). A plain member can read their
  co-members through RLS anyway; the menu simply shows the list to managers.
- **The ☰ menu** only hides what the server and database refuse anyway: a
  manager gets rename, invite / open links (only when `canShare`, i.e. kind
  `shopping_list`), members and delete, never "leave"; a plain member gets
  "leave" only when someone else is on the list. While loading: clear / type
  and a dimmed, never-usable "loading sharing options…" row where "invite"
  would be (not hidden, not a live button). When the read FAILS (network,
  server): only clear / type — never rename / delete on a guess. Only when the sharing function is truly MISSING in the database
  (PostgREST `PGRST202`, Postgres `42883`: `20261215000007` not applied yet)
  is the menu the one from before sharing (rename, clear, delete), with no
  error. A list that is not readable shows "You no longer have access".
  `leave_list_org` checks "a member" before it locks the org's memberships.

**Reasoning:** An org id from the browser is a claim; a list id read back through
RLS is a fact about what this person may see. The server check keeps rename /
delete safe before #40 reaches the database, and the database keeps them safe
from a direct call. New functions were needed because `invite_links` has no
grants at all, "is a manager" must be asked about other people, and a list must
be leavable even when it is someone's only org.

---

## 60. A Member's Email (and Phone) Is Readable by the Org's Admin Only

**Decision:** `authenticated` no longer has table-wide SELECT on `public.users`
— only `id, display_name, avatar_path, created_at` (migration
`20261215000001`). The row policy "users can read self and co-members" is
unchanged, so co-members still see each other's name and photo, never the
email. The one client path to emails is `public.get_org_member_contacts(org)`
(SECURITY DEFINER): it returns the org's active members' emails only when the
caller holds an `is_admin` role in an active membership of that exact org, and
an empty result for anyone else. In the app, `lib/org-members.ts`
(`listOrgMembersWithContacts`) replaces `@platform/auth`'s
`getOrganizationMembers` for `staff.list_members` and `shifts.list_org_members`,
and both handlers refuse a caller whose `ctx.isAdmin` is false ("denied"). Until
the migration is applied the RPC is missing (`PGRST202`) and the admin's emails
are read the old way, so deploy order does not matter. A user's own email comes
from the auth session, as before. Platform admins read emails through the
service client in their own tool. `getOrganizationMembers` itself is unchanged
(packages untouched); after the migration it fails for a user client, which
affects only the manual scripts `verify-platform-owner.ts` and
`verify-soft-delete.ts`.

**Reasoning:** Table-wide SELECT let every co-member — including a stranger who
joined a shared list — read every member's email straight from PostgREST, and a
phone worker's internal address is their phone. Column privileges close it in
the database, where a worker cannot bypass it; the server check makes the two
member lists admin-only even before that.

**Businesses only (migration `20261215000008`):** a shopping list's or training
plan's owner is "admin" of its own org, and since invite links (#52) strangers
can join a list. So `get_org_member_contacts` now also returns nothing unless the
org is an ordinary business: `kind = 'general'` AND no `workout_plans` row AND no
`shopping_lists` row in it. Training plans are created as `general` (the kind is
fixed forever), but a plan's org always holds exactly its one plan, so the plan
row marks it; a future `training_plan` kind is excluded by the kind check
anyway. Failing closed: a list or plan row inside a business would only hide that
business's emails from its manager. No app change — staff and shifts read the
same RPC, and a business manager's result is unchanged.

## 66. Every User Always Has One Personal Space, Which They Cannot Leave

**Decision:** Every account has exactly one personal space — a root org of the
new kind `personal`, owned by the user (`organizations.personal_owner_id`,
unique, set once, `on delete cascade` from `users`). Migration
`20261215000009` (its comments say "#64": they were written before the invite
sections took #64/#65; this section is the one they mean). It is made by ONE function, `ensurePersonalOrganization`
(@platform/auth, service client, idempotent; a concurrent second call hits the
unique index and returns the existing space), called from every path:
- **signup** (incl. signup through an invite link `/i/<code>`):
  `signUpWithNewOrganization(..., { personal: true })` — the signup org IS the
  space (owner filled in right after the user exists, before the membership);
- **an employee added by a manager** (staff tool, incl. a phone worker):
  `addMemberToOrg` calls it AFTER the business membership, for a new account and
  for an existing one that lacks a space;
- **Google**: `provisionNewAccountIfNeeded` now asks "has no personal space"
  (not "never in any org"), so a removed employee or an older account gets one;
- **every app entry**: `requireSession` calls it when none of the user's
  memberships is `personal` (a safety net; on failure it backs off for 5 minutes
  for that user only, per server, and never blocks the app). A first entry
  fires several requests at once (the page and prefetches): one creates the
  space, the others must see it. Next memoizes identical GET fetches within a
  render, so their "look again" reads would return the first, empty answer and
  send the user to /no-organization — so those re-reads carry their own
  AbortSignal (never memoized; nothing aborts it), found in testing after
  the migration.

The space cannot be hidden or left: `hideOrganizationForCurrentUser` /
`leaveOrganizationForCurrentUser` return `personalOrg`, the organizations
screen shows it as "המרחב האישי" with no remove control, and the database refuses
it for every caller (triggers `organizations_personal_guard`,
`memberships_personal_guard`): no `deleted_at` on the org or on the owner's
membership, and nobody but the owner may join it. Only deleting the account
removes it (cascade).

Landing: with no valid org cookie, `requireSession` now picks the earliest org
that is NOT the personal space, so a new employee or an invited user lands in the
business they were invited to. After that, which space opens is the shell's
"last space" (not this decision).

A personal space is not a business: `get_org_member_contacts` already answers
only for `kind = 'general'` (#60), so it never returns member emails, and the
admin tool's businesses list / counts leave it out.

No backfill: the migration changes no existing org (no kind, no owner). A signup
org may be a real business today (a solo owner's restaurant, e.g. the pilot's),
and the data cannot tell them apart safely. Every existing user gets a NEW
personal space at their next sign-in (the safety net), and their existing orgs
stay exactly as they are — the new one is labelled "המרחב האישי", even when an
old org carries the same name.

Before the migration is applied the code degrades to today's behaviour: signup
falls back to an ordinary org, `ensurePersonalOrganization` fails softly, and
the org's `kind` (which exists since #64) is read as before.

**Reasoning:** One marked space per user gives the shell a stable "home" that
cannot disappear, and keeps businesses and personal data apart. Doing it in one
function plus a safety net means every path — including ones added later — ends
in the same state, and the database guards make "cannot leave" true even for a
server bug or the service key.

**Open point:** a personal space cannot take other members (the DB refuses), so
the staff tool there cannot add employees: a new owner creates a business from
the organizations screen. No current business is affected (nothing existing is
marked personal).

## 67. One Server Gate for "May This User Act" — Email Confirmation Enforced Everywhere

**Decision:** `lib/acting-user.ts` is the one place the server decides who is
acting and whether they may: `getActingUser(supabase)` (the fresh
`getCurrentUser` read, then `assertMayAct`) and `assertMayAct(user)`, which
`requireSession()` calls too. Today it enforces #59: with
`NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED=true`, a self-signup past its 7 days without
confirming is redirected to `/verify-email` by EVERY page, server action and
route that acts for a user — `runIntentAction` and every other action already
went through `requireSession()`; the identity-only paths now go through
`getActingUser`: joining through an invite link (`/i/<code>` page and its join
action), set-password's action, the platform-owner check, and the account /
profile reads. Open to such a user: the `/confirm` link, "send the link again"
(`verify-email/actions.ts`), signing out, and signing in itself (login,
`/join`, Google) — signing in is not acting; whatever they reach next comes
through the gate. Flag off: `emailConfirmOverdue` is always false, nothing
changes.

ESLint (`apps/cortex/eslint.config.mjs`) forbids importing `getCurrentUser`
from `@platform/auth` anywhere in the app except the gate, the open flows above,
and the two framework-free cores that run behind `requireSession()` — so a new
action cannot skip the gate by accident.

**Reasoning:** The proxy refreshes tokens and is explicitly not a security
boundary (its header); the pages and actions are. One function those all call,
plus a lint rule, is the closest thing to a single choke point the App Router
has, and it keeps "who may act" in one file for the next rule (e.g. blocked
accounts).

**Not covered:** a call straight to the database (PostgREST) with the user's own
token. Closing that needs the same rule in RLS (a migration reading
`app_metadata` from the JWT) — a separate decision.

---

## 68. Joining a Business by Link Is a Request; Only Its Manager Approves

**Decision:** A business (an org of kind `general` that holds no training plan
and no shopping list — the same test as #60's contacts rule; a personal space is
kind `personal`, so never one) gets ONE open join link, kept in the same
`invite_links` table and opened on the same `/i/<code>` page as #64 / #65. No
second mechanism: a new column `invite_links.purpose` (`tool` | `org_join`); an
`org_join` row names no tool and no target (`definition_id` is now nullable;
a CHECK fixes each purpose's shape), never expires on its own
(`expires_at = 'infinity'`), never counts uses, and lives until a manager
cancels it. A partial unique index allows one open `org_join` link per org;
"new link" cancels the old one in the same call. Every #64 / #65 function
already refuses an `org_join` link (its tool key is null), so none was changed.

Opening the link and tapping "Continue" creates a PENDING REQUEST in
`org_join_requests` (RLS on, no policies, no grants), never a membership. A
request gives nothing: no membership, no role, no read under RLS. One row per
(org, person): a second tap changes nothing. After a rejection the same link
answers `declined` and writes nothing; only a NEW link (the manager's choice)
lets that person ask again, so a refused person cannot keep pushing to the top
of the list. At most 100 waiting requests per org (people already in do not
count). A tap and an approval of the same person are serialized (an advisory
lock per org + person), and a request left pending by someone added by hand
meanwhile is closed on their next tap. An active
member's tap answers `member` and writes nothing (the app opens the business).
A phone-only staff account (internal address `@staff.binael.co`, #48) is
refused (`join_staff_account`) and asked to have the manager add them; anyone
else may ask, including someone already in another business.

Only a holder of `members.manage` in THAT org reads the requests
(`list_org_join_requests`) and approves or rejects them; anyone else gets
"not found". Email and phone are returned only under #60's rule (an `is_admin`
role in a business); a non-admin manager sees the name only. The phone is the
one the app keeps on the account (`app_metadata.cortex_staff_phone`); nobody
signs up by phone. Approval adds the person exactly as the staff tool's manual
add does (`addMemberToOrg`): a membership plus the org's non-admin role
("Member" exactly — never an admin role, and no fallback to another role the
manager cannot see; without it nothing is added), the role written
AS THE MANAGER, so the role guard (20260717000003) decides it against the
manager's own rights. No ticket and no new guard branch: a manager who could
not add the person by hand cannot approve them either. Someone who left comes
back with every old role wiped (a returning last admin is refused, as in #64).
No tool is installed, as with a manual add. Functions:
`create_org_join_link`, `get_org_join_link` (the code itself, for the
manager's screen and QR), `revoke_org_join_link`, `get_public_org_invite`
(anon: business name, inviter's display name, valid or not — unknown and
invalid look the same), `request_org_join`, `list_org_join_requests`,
`approve_org_join_request`, `reject_org_join_request`. Migration
`20261216000001`. Docker harness: `pnpm --filter @platform/db
verify:org-join-sql`.

**The page** is #65's `/i/<code>`: when the code is not a valid list invite it
asks `get_public_org_invite` and shows "<inviter> invited you to join
'<business>'", sign in / sign up (coming back with `next`), or "Continue".
Rendering never writes; "Continue" is a server action (`requestOrgJoinAction`,
the same identity-only door as the list join: `getActingUser`, the RLS client,
the form sends only the code; the rules are all in `request_org_join`). A
waiting request shows "Request sent — waiting for the manager's approval". An
active member goes straight into the business (the org switcher's cookie). A
phone account gets "Ask the manager to add you". Any dead link gets #65's one
line. The joiner's active space is never touched: after approval the business
just appears in their org switcher. Pure logic in `lib/org-join.ts`
(`smoke:org-join`).

**The manager's screen** is the staff tool's "Join by link" section
(`?view=join`, from ☰; a banner on the employees screen when requests wait):
the link with WhatsApp / copy / QR (`components/QrCode`), "new link" and
"cancel link" (each after a confirmation), and the waiting requests with name,
phone, email and Approve / Reject. Five intents (`staff.get_join_link`,
`create_join_link`, `revoke_join_link`, `list_join_requests`,
`decide_join_request`), always on `ctx.orgId` (a decision only for a request of the active org) and the RLS client, each one
database function (`tools/staff/join-requests-core.ts`, `smoke:staff-join`);
expected refusals come back as results the screen explains. The code and the
requests (names, emails, phones) are redacted from `ai_log` (`redactInLog`).
The staff tool stays admin-only, so a plain member never sees this screen; the
database rule (`members.manage` in that org) is the boundary underneath.

**Reasoning:** A business link is passed around (WhatsApp groups, a QR on the
wall), so whoever holds it must not get in: the manager is the gate, every
time. Reusing the table, the code generator, the page and the "only on a tap"
rule keeps one mechanism to secure; writing the role as the manager reuses the
guard that already protects manual adds, instead of opening a second door.

---

## 70. A List Is Not a Space: It Is Never Shown as an Org or Made the Active Org

**Decision:** A *space* is an org of kind `personal` (#66) or `general` (a
business or a space the user made). Anything else (`shopping_list`, later
`training_plan`) is a *list*. One pure module, `lib/spaces.ts`, holds the rule
(`isSpaceKind`, `pickActiveOrg`; `smoke:spaces`):
- **The org switcher** (profile → Organizations) shows spaces only. Lists live
  in their tool ("My lists" in shopping keeps reading every list, unchanged).
- **The active org**, chosen on the server in `requireSession()`: a cookie that
  names a space the user belongs to → it; a cookie that names a list, or an org
  the user is no longer in → the personal space; no cookie → as before, the
  earliest `general` org, else the personal space. Only with no space at all
  (the personal-space safety net failed) does it fall back to the earliest
  membership. Only the active-org lines of `requireSession()` changed; the
  cookie is still matched only against the caller's own memberships.

Training plans are still `general` today, so they are spaces by this rule and
the training tool (which opens a plan by making it the active org) is
untouched; moving them to their own kind is the training tool's work.

**Reasoning:** A list is a small org only so it can be shared; showing it as a
business ("Home · gzxv8k") or working inside it as the active org confuses the
user and lands them in an empty shell. Enforcing it where the active org is
decided, not in a screen, means an old or hand-edited cookie cannot bring it
back.

---

## 71. "You Have No Organization" Is a Safety Net With Two Buttons

**Decision:** `/no-organization` (reached only when `requireSession()`'s
personal-space safety net, #66, could not make the space) shows a short line,
**Create personal space** and **Sign out**. "Create" is a server action
(`app/(auth)/no-organization/actions.ts`) that checks identity alone
(`getActingUser`, the #67 gate; `requireSession()` would loop back here) and
calls the same `ensurePersonalOrganization` every path uses. It can only make
or return the caller's own space (idempotent, one per user). On success it sets
that space as the active org and goes to `/`; on failure the screen shows one
translated line — also when the space exists but the user cannot enter it (its
membership or the space was soft-deleted), checked through the user's own RLS
client, so the button never "succeeds" into a silent bounce back here. "Sign
out" is the profile's `signOutAction`, as on
`/verify-email`. The page itself still reads no identity; a logged-out visitor
who taps "Create" is sent to `/login`. No migration, no new permission.

**Reasoning:** The safety net backs off for five minutes after a failure, so a
user who lands here once had no way forward but to wait or ask someone. A
manual retry of the same mechanism, plus a way out, fixes that without a new
door: it does nothing the safety net would not do on their next entry.

---

## 72. Shifts: "Left" Replaces Deleting an Employee, and Takes the Tool Off Their Home Screen

**Decision:** In the shifts tool a manager no longer deletes an employee; they
mark them **left** (`shifts.set_employee_left`, `shift_employees.left_at`), and
**return** clears it. The row stays, so past schedules and submissions keep
pointing at it. A left employee is not offered for assigning, is hidden from the
active lists ("עזבו" section with "החזר"), and is "not in the tool" on their own
screen. The home-screen tool follows the same safety rule as #51, now both
ways: only after the RLS update really changed the row (the manager's own
client; a caller without `shifts.manage` changes nothing and gets "denied"),
the service client deletes that user's shifts `app_instances` row in that org
(`install-logic.ts`, "uninstall") on "left", and installs it again on "return".
A manager who is also on the rota keeps the tool when marked left (they still
run it); if their admin role cannot be checked, the tool stays.

**Reasoning:** Deleting an employee would erase their history (assignments,
submissions) or be refused by the foreign keys once a schedule exists; "left"
keeps the past intact and is reversible. Removing the tool from the home screen
is the visible half of "left", and gating it on the RLS write keeps the decision
in the database. `app_instances` has no client write policy, so the service
client is needed, as in #51. No migration, no `packages` change.

## 73. The Floating Bar Never Grows Past the Screen

**Decision:** The tools' shared floating bar (`components/floating-bar`, #52)
stays the detached capsule it is: sticky a little above the fixed tab bar, with
a shadow and a blur. It is now capped at the width of the screen's content
column (`max-w-full`), so it keeps the content's side margin on every phone.
When a tool's sections don't fit (shifts' four sections on a 320px phone ran
past both edges), `BarSegments` scrolls sideways inside the capsule, and the
active section is kept in view. ☰ sits outside that scrolling row, so it never
scrolls away and its menu is never clipped. What each tool puts in its bar is
unchanged. No migration.

**Reasoning:** The capsule is meant to float, not to touch the edges. Scrolling
only the sections is the smallest change that keeps every tool's bar intact.

## 74. The Spaces Fan: Long-Press Home to Switch, Create or Rename a Space

**Decision:** A long-press on Home in the tab bar (or right-click / the
context-menu key) opens a fan: the user's spaces (#70: `personal` and
`general`, never lists) as small floating word-buttons on a quarter-circle arc
around Home. "כללי" (the personal space, always under that name) is straight
above Home, the rest go down the arc earliest-joined first, and "+" is last.
At most five share an arc; more open a wider arc above. Words are placed by
their measured widths (`lib/space-fan.ts`, pure, `smoke:space-fan`), so none
touch (on a very narrow screen, a word pushed in from the edge may).
The active space is in the accent color. There is no backdrop and no
screen-covering layer: the fan is a zero-size fixed root in a portal with each
word `fixed`, and a tap anywhere else or Escape closes it. A normal tap on
Home is unchanged.

- **Switch:** `switchSpace` (`lib/spaces.actions.ts`) re-reads the caller's
  memberships under RLS, writes `ORG_COOKIE` only if the id is one of their
  spaces, and the page does a full load of `/` — the Organizations screen's
  mechanism. `requireSession()` is untouched and still re-checks the
  cookie on every request (#70).
- **Create:** "+" opens a small floating panel (name, "Create", "Cancel") that
  calls the existing `createOrgAction` (the caller becomes the admin), then
  `switchSpace` to the new space (if that check fails, the client cookie, as
  the Organizations screen always did; `requireSession()` re-checks it). The Organizations screen's create form is now
  an "Open a business" word that opens the same panel.
- **Rename:** a long-press on a business the caller manages opens the same
  panel with its name. `renameSpace` checks membership, `general` kind and an
  admin role under RLS, then writes with the service client (there is no
  UPDATE policy on `organizations`), filtered by id and `kind = 'general'`.
  Same name rules as creating: trimmed, not empty, at most 200, not the name of
  another of the caller's spaces, and not "כללי"/"General". "כללי" is never
  renamed. A long-press never
  counts as a tap.
- **Not done:** deleting and reordering spaces in the fan.

No migration.

**Reasoning:** Switching spaces is frequent and was two screens deep. The fan
reuses the existing create and switch paths, and the server checks the target
again, so it adds no new way into an org.

---

## 75. A Tool Appears in the Spaces Its User Picks; Long-Press a Tool Word to Choose

**Decision:** A long-press on a tool word in the top row (or right-click /
Delete) makes all the tool words wiggle and opens a small floating panel under
that word: "<tool> appears in:" with one word-button per space of the user
(#70, #74). A lit word means the tool is installed there; tapping toggles it.
This replaces the old long-press menu: removing a tool from the current space
is unchecking that space, and pin / unpin moved into the panel as a small word.
No backdrop: a tap outside the panel or Escape closes it.

- **"Appears in" is the existing install** (#28): the user's own
  `app_instances` row for that org. On = `installAppFor`; off =
  `uninstallAppFor` (new, server-only, used by `uninstallApp` too), which
  deletes only that row — the tool's data stays.
- **Who may** (`lib/tool-spaces.actions.ts`, server-enforced): identity from
  `requireSession()`; the target must be one of the caller's own spaces, re-read
  under RLS (`lib/spaces-core.ts`, server-only, also used by #74's actions); a
  tool marked `requiresAdmin` may be ADDED only where the caller is an admin —
  the catalog's rule, now enforced on the server (here and in `installApp`).
  REMOVING is always allowed: it deletes only the caller's own install row, so
  a demoted manager can still clear it. Any other tool: any member, for
  themselves, as today. Unknown or unavailable tools are refused. A space
  where the caller may not add it is shown locked.
- Removing it from the space you are in while on its page goes home.

There is no separate "may install tools" permission in the schema, so the
admin-only rule above is the whole business check. No migration.

**Reasoning:** Choosing where a tool lives belongs next to the tool, not in
each space's catalog. Reusing the install row keeps one meaning of "installed"
and never touches data.


## 76. Edit Mode: Drag the Tool Words and the Home Windows, Hide a Window

**Decision:** Long-pressing a tool word (#75) or a Home window turns on edit
mode. The tool words and the Home windows wiggle and can be dragged to a new
place. Each Home window shows an eye: a hidden window disappears from Home but
the tool stays installed in the space and stays in the top row. A small
floating bar, "Drag to arrange · Done", ends edit mode (so do Escape and
leaving the page). In edit mode a tap on a word opens its panel and a tap on a
window does nothing, so nothing navigates by accident.

- **Two separate orders:** the top row order and the Home window order are
  independent, plus a hidden set (`lib/shell-layout-core.ts`, pure, smoke
  `smoke:shell-layout`). A tool not in the saved order keeps its default place
  at the end; a removed tool simply drops out.
- **Stored on the device, like pinning** (`cortex.pinnedApps`): localStorage
  key `cortex.layout.<userId>.<orgId>`, so it is per user and per space. No
  migration, no server code. It does not sync between devices yet; a table for
  that is follow-up work.
- **Pins still lead:** the saved row order applies first, then pinned tools
  are pulled to the front, so pinning moves a word even after a drag.
- **Drag** is a small pointer-based sortable (`lib/use-sortable.ts`), no
  library. Mouse: picks up after a few px. Touch: a tool word drags at once;
  a Home window drags at once from its ⠿ handle (next to the eye), and from
  anywhere else on it only after a short hold, so a swipe on a window still
  scrolls Home in edit mode. In edit mode the tool row wraps onto more lines
  instead of scrolling sideways, so every word is in reach and drags at once. A touch
  picks up only past ~12px, so a shaky tap stays a tap. Near the edge the
  list's scroll container scrolls a step (on Home that is the shell's own
  scroll area, so the header and row scroll with it, as in any scroll). The press is
  followed on the window (a live reorder moves the node and would drop
  pointer capture). RTL-aware; swallows only the click that ends a drag.
- **Keyboard:** hide / show (the eye) and "Done" work by keyboard; reordering
  by keyboard is follow-up work.

**Reasoning:** Arranging is a personal view preference, not data, so it lives
where pinning already lives; the same long-press that opens #75 is the natural
door into arranging.

## 77. The Store: "+" in the Tool Row Opens a Simple List That Adds to a Chosen Space

**Decision:** "+" at the end of the tool row now opens the store (`/store`),
like a tool: the row stays and "+" is marked. "All tools" (the catalog, #28) in
the bottom bar is unchanged.

- **Header:** back, "Store", and "Adding to: <space> ▾". It always starts
  as "כללי", the personal space: a new tool starts there, and the long-press
  panel (#75) adds it to more spaces. ▾ picks another of the user's spaces
  without switching to it. (The catalog, "All tools", still adds to the
  ACTIVE space — deliberately different.) After adding into a space the user
  is not in, a short "Added: <tool> · <space>" line says where it went.
- **List:** grouped by the manifest's `category`, one row per tool. Each row has
  the icon, the name, one explaining line (`storeLines.<toolId>` in the shell
  dictionary; a tool without one shows none) and an action:
  - "Add".
  - "Installed ✓".
  - For an admin-only tool where the user is not an admin there: a lock with
    "Admins".
  - For a tool that is not available: "Not available", as in the catalog.
  - Known: two tools are both called "יומן" (journal and the calendar
    placeholder), in the catalog too. Renaming one is follow-up work.
- **Floating bar** (the shared #52 bar, on the accent's violet): ☰ to pick a
  category | All | Installed (what is in the chosen space, each with "Remove")
  | search.
- At the end: "Can't find what you need? Talk to us", marked "Soon". There is
  no request mechanism yet; that is follow-up work.
- **Data:** one read, `getStoreState(target)` (`lib/store.actions.ts`). It
  returns the caller's spaces (RLS, `readMySpaces`) and the tools installed
  for them in the target. An unknown target falls back to the active space.
  Add and remove are #75's server-checked `setToolInSpace`, with the same
  rules: only the caller's own spaces, admin-only tools added only where they
  are an admin, removing deletes only the install row. No migration.

**Reasoning:** Adding a tool is the "+" next to the tools, and it should say
where it adds. Reusing #75's checked write keeps one rule for "this tool is in
that space".

## 78. After Login, a Full Page Load — Not a Client Navigation

**Decision:** Leaving `/login` for a signed-in user is a full page load
(`window.location.replace`, so `/login` does not stay in history), never a
server `redirect()`, in both places that did it:
- `loginAction` returns the landing (`to`, built on the server by
  `landingAfterSignIn` over the sanitised `next`) and `LoginForm` goes there;
- the page's identity guard (an already-signed-in visitor) renders `LeaveTo`,
  which does the same. This one matters most: the action sets the session
  cookies, so Next re-renders `/login` on the client right after it, and the
  guard's old `redirect("/")` started the double redirect by itself.

Only the password login changed; signup, Google, passkeys and `/i/` are as they
were. `landingAfterSignIn` never returns `/login` itself (a `next` of `/login`
becomes `/`): a client-side `replace` to the same page would reload forever,
where a server redirect loop was at least stopped by the browser.
**Open:** `/set-password`'s action still ends with `redirect(next)`; an org-less
user who sets a password and lands on `/` could hit the same crash. Not changed
here — same fix when needed. (Done in #81.)

**Reasoning:** When the landing page redirects again on the server
(`requireSession()` → `/no-organization`, and likewise `/set-password` or
`/verify-email`), Next 16's client router turns the first redirect (from
`/login`) plus that second one into a hard navigation thrown from inside its
own render (`app-router.js`, `pushRef.mpaNavigation`); the
next render has a different number of hooks and React crashes with error #310
("This page couldn't load"). A full page load makes every server redirect a
plain HTTP one, needs no change to `requireSession()` or the proxy, and also
starts the signed-in app with a fresh client cache.

## 79. "All Tools" Opens the Store: One Place to Add a Tool

**Decision:** "All tools" in the bottom bar now goes to `/store` (#77), the
same page as "+" at the end of the tool row, and is marked there. Non-admins
sent away from an admin-only tool page (orders, candidates, staff) also land on
the store instead of the catalog. (The redirect checks the ACTIVE space; the
store's lock checks the space it is adding to, which starts at "כללי", so the
tool is not necessarily shown locked there.) The offline app shell
(`public/sw.js`) caches `/store` in place of `/catalog`. The old catalog (`/catalog`, #28) is
no longer linked from anywhere but is NOT deleted yet. What it does that the
store does not, to decide before removing it:

- Tapping a tool in the catalog OPENS it (installing it first if needed). The
  store only added or removed; #80 gives it an "Open" button for an installed
  tool, so this gap is closed (installing and opening are still two taps).
- The catalog adds to the ACTIVE space; the store starts at "כללי" (#77). This
  one is on purpose.

No migration.

**Reasoning:** Two pages that both add tools, with different rules about where,
confuse. The store says where it adds; the catalog stays reachable by its
address until removing it is approved.

## 80. "Open" in the Store: Opens the Tool in the Chosen Space

**Decision:** In the store, a tool installed in the chosen space ("Adding to")
has an "Open" button: next to "Installed ✓" in All, and next to "Remove" in
Installed. It always calls `switchSpace` first (#74: the server re-reads the
caller's spaces and writes the cookie only for one of them; this also covers a
switch made in another tab). If the chosen space was already the active one it
then navigates to the tool; otherwise it does a full page load of the tool, so
the whole app reads the new space. If the switch is refused it shows the
store's usual "action failed" line and stays. A tool not installed there has no
"Open" (add it first), nor does an admin-only tool where the user is not an
admin (its page would send them back to the store). No migration.

**Reasoning:** The store is now the one list of tools (#79); opening a tool
from it was the one thing the old catalog did that it did not. Reusing the
fan's checked switch adds no new way into a space.

## 81. Set-Password Leaves With a Full Page Load; Login Keeps the Email

**Decision:** The open item of #78 is closed the same way. `setPasswordAction`
(the screen `/join` and the password-reset link land on) returns the landing
(`to`, the server-sanitised `next`) instead of `redirect(next)`, also for the
"same password" success, and `SetPasswordForm` leaves with
`window.location.replace(to)`. Its "skip" link is a plain `<a>`, so skipping is a
full load too. `/join` is unchanged: it redirects once, to `/set-password`,
which does not redirect again. The "no session → /login" guard stays a
`redirect` (`/login` renders for a signed-out visitor, nothing chains).

The login form's email / phone field is now controlled: React 19 resets a
form's uncontrolled fields after its action, so a wrong password used to empty
it. The password field stays uncontrolled and is the only one that clears.

`requireSession()`, `proxy.ts`, `lib/acting-user.ts` (#60), the personal space
(#59) and `packages` are untouched. No migration.

**Reasoning:** Same cause as #78: an action redirect followed by a landing that
redirects again crashes Next 16's client router (React #310). A full page load
makes every redirect a plain HTTP one. Keeping what the user typed is the
expected behaviour of a login form.
