# Cortex — Roadmap

The single source of truth for build order. Read this before planning any
Cortex DB or auth work. Update the status table when a step lands.

## Where this fits

- `docs/Cortex-SubApp-Standard.md` — the sub-app contract (SEE KNOWN DEBTS: §2
  and §6 are stale).
- This file — build order and what is still open.
- `packages/db/README.md` — the migration list.

## The access model (locked — do not relitigate)

Four questions, four answers, one enforcement point:

| Question | Answered by |
|---|---|
| Who are you? | `users` |
| Where are you? | `memberships` |
| What may you do? | `roles` + `permissions` (exists in my-platform) |
| Which row? | `visibility` + `record_grants` (being built) |

Flat ReBAC in Postgres. NOT OpenFGA/SpiceDB — RLS is the asset; an external
engine removes it from the loop (Postgres cannot call HTTP mid-query) and
breaks Realtime.

Mandatory helper shape: `SECURITY DEFINER`, `STABLE`, `set search_path = ''`,
`deleted_at`-aware. Pattern reference: `private.auth_user_is_member_of`.

### The rule that everything rests on

Membership is a BLOCKING condition, never an alternative:

    can_read(row) =
      is_member_of_tree(org_id)          <- AND. always. blocks first.
      AND ( visibility = 'org'
            OR (visibility = 'private'    AND owner_id = auth.uid())
            OR (visibility = 'restricted' AND a grant exists: user|role|group) )

`can_write` / `can_grant` follow the same shape.

The old `owner_id = auth.uid() OR is_member(org)` was a bug: the left branch
bypassed membership, so a departed employee kept reading org data. It existed in
three tables, all of which were rebuilt in step 3. Never reintroduce the OR.

Inheritance flows DOWNWARD ONLY: a member of a parent org reads a child's rows;
a member of a child reads nothing of the parent's.

## Status

| # | Step | Blocks login? | State |
|---|---|---|---|
| 2 | `organizations.parent_id` + `is_member_of_tree` | — | DONE, pushed |
| 3 | drop+rebuild Cortex tables: `-instance_id`, `org_id` NOT NULL, `+visibility` | — | DONE, pushed |
| 4a-1 | `groups` + `group_members` | — | DONE, pushed |
| 4a-2 | `record_grants` + subject-in-tree trigger | — | DONE, pushed |
| 4b-1 | `can_read` + wire inventory_items | no (1) | DONE, pushed |
| 4b-2 | `can_write` / `can_grant` | no (1) | DONE, pushed |
| 4c | trigger: `visibility` / `org_id` / `owner_id` immutable | YES | DONE, pushed |
| 4d | `shell.grant_access` — the only door to granting | YES | DONE, pushed |
| 4e | tighten client grants: Cortex tables + future public tables | — | DONE, pushed |
| 3b | `events.org_id` NOT NULL + add `ai_log.org_id` | YES | DONE, pushed |
| 5 | forbid role-assignment escalation (trigger, NOT the split — see (3)); delete `users.view` | YES (2) | DONE, pushed |
| 6 | personal organization on signup (trigger + role bundle) | in progress — ARCHITECTURE.md #66 (one function + DB guards, not a trigger) | migration `20261215000009` written, not applied |
| 7 | Cortex -> real DB -> auth -> inventory end-to-end | — | IN PROGRESS (7a-7d pushed) |
| 7a | `Ctx` scoped by `org_id`; `instance_id` demoted to audit metadata | — | DONE, pushed |
| 7b | auth + active-org resolution; per-page `requireSession()` guards | — | DONE, pushed |
| 7b'' | a list is never the active org nor shown in the switcher (spaces = `personal`/`general`) | — | in progress — ARCHITECTURE.md #70, no migration |
| 7b''' | "no organization" screen: create personal space + sign out | — | in progress — ARCHITECTURE.md #71, no migration |
| 7f | shell spaces (plan: `docs/shell-spaces-plan.md`) — 1: the floating bar never grows past the screen | — | in progress — ARCHITECTURE.md #73, no migration |
| 7f-2 | shell spaces 2/5: long-press Home opens the spaces fan (switch, create, rename) | — | in progress — ARCHITECTURE.md #74, no migration |
| 7f-3 | shell spaces 3/5: long-press a tool word to pick the spaces it appears in | — | in progress — ARCHITECTURE.md #75, no migration |
| 7f-5 | shell spaces 5/5: the store — "+" opens a list that adds tools to a chosen space | — | in progress — ARCHITECTURE.md #77, no migration ("talk to us" = soon) |
| 7f-6 | "All tools" in the bottom bar opens the store; the old catalog is unlinked, kept until its removal is approved; "Open" for an installed tool | — | in progress — ARCHITECTURE.md #79, #80, no migration |
| 7f-7 | `/set-password` leaves with a full page load (as login, #78); a wrong password keeps the email / phone | — | in progress — ARCHITECTURE.md #81, no migration |
| 7f-4 | shell spaces 4/5: edit mode — drag words and Home windows, hide a window | — | in progress — ARCHITECTURE.md #76, no migration (device storage; cross-device sync is follow-up) |
| 7b' | login moved out of `AppShell` into `(auth)` / `(app)` route groups | — | DONE, pushed |
| 7c | `runIntent` server-side; Supabase `CortexDb` adapter; reads via RLS | — | DONE, pushed |
| 7d | sign-out | — | DONE, pushed |
| 8 | `connections` + messaging (cross-org) | no | off the critical path |

Remote migration count: **36** (`20260605000001` … `20260717000011`) — 36 committed
migration files on `feat/cortex-shell`, all pushed (notes / expenses / journal /
tool-delete-path / `set_member_role` RPC all landed). Six tools now exist:
inventory, tasks, staff, notes, expenses, journal. Unlike the earlier findings in
this file, the grant/policy surface WAS queried directly against the production
catalog this session (`aclexplode(relacl)`, `pg_policies`); that query — not
migration-file inference — is the source for the corrections in this update.

(1) Step 4b does not block reading. The current policy —
    `is_member_of_tree(org_id) AND visibility = 'org'` — works and fails closed.
    4b EXTENDS it to `private` / `restricted`. It is an extension, not a
    precondition.
(2) Step 5 blocks only because step 6 seeds roles. Ordering matters: if 6 runs
    first it seeds the OLD permission vocabulary, and 5 then needs a data
    migration over auto-created roles. 5 MUST precede 6.
(3) The `members.manage` / `members.manage_admins` SPLIT was dropped, deliberately.
    `20260717000003` enforces the boundary with a trigger instead, which makes the
    permission unenforceable-by-construction: assigning an is_admin role already
    requires holding one, and every is_admin holder implicitly has all permissions
    via `auth_user_has_permission`'s `r.is_admin` branch — so the new key would be
    granted-but-never-fired, the same defect that step deletes `users.view` for.
    Step 6 now has a hard dependency on 5's BOOTSTRAP exemption: the escalation
    trigger fires for `service_role` too, so a personal org's first admin role can
    only be assigned while that org has zero role rows. Build 6 to place exactly
    ONE membership_roles row per new org; a second no-JWT insert raises.
(4) Step 6 does NOT block login and is not on the current critical path — see below.

Step 6 is not a login blocker. There is no `signUp` call anywhere in the repo:
every account is provisioned WITH a membership (the admin/owner create paths), so
"zero memberships" is unreachable through the UI, and `org_id` NOT NULL on every
Cortex table never strands a real user today. Step 6 is therefore not "add a
trigger to signup" — it is "build self-service signup", a product decision, and
the personal-org trigger is its second half. Note (3) still governs how that
trigger must behave when it is built: exactly one `membership_roles` row per new
org, because the bootstrap exemption fires only while an org has zero role rows.

### Profile screen

Build order: 1a basic profile, 1b photo, 2 business card, 3 tool data
(supplier catalog, employee hours), 4 stories. Rule: **the tool manages, the
profile shows** (ARCHITECTURE.md #35).

- **1a (status tags + name edit): DONE** (#10). Tags under the name: "owner"
  for an org admin, plus the user's shift positions in the active org, read
  through the shifts tool's own `shifts.list_my_positions` intent. A badge on the
  avatar opens `/profile/edit` (name only). Migration `20261020000001` applied
  2026-10-22.
- **1b (profile photo): DONE** (#11). Tapping the
  large avatar opens choose / remove photo. The image is shrunk to 512px in the
  browser, uploaded with the user's own session to the private `avatars` bucket
  at `<user id>/avatar`, and the server records `avatar_path`. The profile page
  signs a 1-hour URL per view. Migration `20261020000002` is NOT applied yet and
  depends on `20261020000001` (it renames that policy).
- **2 (business card): DONE** (#16). A card the user
  creates (name required; role/field, phone, short description, image
  optional). Table `business_cards` is personal (no org) and built for many
  cards per person; the editor at `/profile/card` offers one. Each card has a
  public page `/c/<slug>` (no sign-in, noindex) with a QR and a "join the app"
  link to `/login?mode=signup`. anon reads only through
  `get_public_business_card(slug)`; images in the public `card-images` bucket
  under the card id. Not linked from the profile screen yet (a small separate
  step after 1b). Migration `20261023000001` NOT applied yet.

### Users

- **Invite links PR 2 — back to `next` after sign-in: in review.** No migration,
  no `packages` change. ARCHITECTURE.md #53.
  - `/login?next=<path>` is honoured by login (email or phone), signup,
    fingerprint and an already-signed-in visit; a "no password yet" account goes
    to `/set-password?required=1&next=<path>`. Unsafe → `/`.
  - Smoke test: `pnpm --filter @platform/cortex smoke:safe-next`.
  - Review fixes: the login screen's Google button carries `next`; signup lands
    through `landingAfterSignIn` like the other paths; `safe-next.ts` also
    rejects paths that normalise to `//` (`/..//evil.com`, `/%2e%2e//evil.com`).
  - Open: `proxy.ts` / `requireSession()` still send a signed-out visitor to
    `/login` without `next`; PR 4 (`/i/<code>`) builds the `next` itself.
- **Passkeys (fingerprint / Face ID / phone PIN): done** (#38). Off unless `NEXT_PUBLIC_PASSKEYS_ENABLED=true`. No
  migration, no `packages` change. ARCHITECTURE.md #50.
  - Login: "כניסה עם טביעת אצבע" under the form (only on a device with a
    built-in authenticator). Shell: a one-time "add fingerprint sign-in?" card.
    My account: the device list, delete, "add this device".
  - To turn on: Supabase → Authentication → Passkeys (relying party ID
    `cortex.binael.co`), then the env var in Vercel and a REDEPLOY (the value
    is baked in at build time). A passkey belongs to one domain, so Vercel
    preview URLs can't use the production passkeys — test on the real domain.
    The variable is not in `.env.example` yet (add it when this merges).
  - Open: the beta API may change (pin `@supabase/supabase-js`, retest on
    upgrade). The client flag is set in `lib/passkeys.ts`; the clean fix is an
    auth option on `createBrowserDbClient` (packages). A passkey sign-in is not
    written to `ai_log` (same as a password sign-in).
- **Continue with Google: done** (#36). No
  migration, no `packages` change. ARCHITECTURE.md #49. OFF until
  `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=true` (build time).
  - Set-password in forced mode: "המשך עם Google" → `linkIdentity` →
    `/google-linked` (PKCE code exchange) → server re-reads the account; only
    with a Google identity: clear the links flag, void outstanding links, clear
    must-set (`lib/google-link-server.ts`). Failure → back with `google=failed`.
  - The Google email must equal the account email; another Google account is
    unlinked at once and the user sees "belongs to a different email". So a
    phone-only employee (internal address) can't use Google.
  - Login: "המשך עם Google" (`signInWithOAuth`) for a linked identity, same
    return route.
  - **Fixes (merged — #53; ARCHITECTURE.md #58):** a brand-new
    Google user (no membership ever) is provisioned like a signup — profile +
    personal org; the button sends `prompt=select_account`.
- **Confirm email within 7 days: merged (#54)** (branch
  `feat/email-confirm-7d`; ARCHITECTURE.md #59). OFF until
  `NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED=true`. Key `cortex_email_confirm_since` on new
  self-signups only; reminder strip; `/verify-email` after 7 days; `/confirm`
  (magic link) clears it. **Before turning on:** the "Magic Link" email template
  must build the `/confirm?token_hash=…&type=magiclink` link.
  - `safeRelativePath` now also refuses control characters and backslashes
    anywhere in `next` (a tab could turn "/	/evil.com" into "//evil.com").
  - Open: "manual linking" is a Supabase PROJECT setting (shared DB). Once on,
    any signed-in session can call `linkIdentity` straight against GoTrue, even
    with our flag off — the email check runs only in our return route. Turn it on
    only together with the flag.
  - Setup checklist (Google Cloud + Supabase): see the PR description.
  - Open: Supabase links a Google sign-in to an existing account with the same
    verified email automatically (that is the email's owner — accepted). A
    Google sign-in with an UNKNOWN email creates a new account with no business
    (it lands on "no organization"). To stop that, turn off "Allow new users to
    sign up" in Supabase — our own signup creates users with the service role,
    which that switch does not block (check on the dev project first).
- **Staff by phone + bulk add: done** (#33). No migration, no
  `packages` change. ARCHITECTURE.md #47.
  - Add form: optional Israeli mobile (`lib/israeli-phone.ts`: any common
    spelling → `9725XXXXXXXX`). `staff.add_member` takes `phone` (checked first →
    `invalidPhone`, nothing created); for an account the add CREATED it is stored
    as `app_metadata.cortex_staff_phone` in the same write as the two flags. The
    link (`staff.issue_login_link`, incl. "send again") returns `phone`, and
    "Send on WhatsApp" opens `wa.me/972…` — a chat with the employee.
  - "Several employees": up to 20 rows, typed or pasted (`tools/staff/bulk.ts`:
    one per line, split on tab/comma/semicolon, pieces read by shape). Rows go
    ONE AT A TIME through the same `staff.add_member` + `staff.issue_login_link`
    (no new write, no new permission). Results: a WhatsApp + copy per employee;
    failed rows stay in the editor with their reason.
  - Open (small): the phone sits in `ai_log` (the add's input and the link's
    output), like the email already does — add `phone` to `redactInLog` if
    phones should not be audited; `cortex_staff_phone` is not cleared after the
    first sign-in (it stays in app_metadata / the JWT) — could be cleared with
    the links flag. A batch left mid-way (navigating away) still adds the rest;
    their links are on the Employees tab ("send again").
  - An employee with NO email: decided — option 1, an internal address
    (see the next item).
- **Staff without email: done** (#35). No migration, no `packages` change.
  ARCHITECTURE.md #48.
  - `lib/staff-email.ts`: no email → `9725XXXXXXXX@staff.binael.co`, built from
    the phone. `staff.add_member` needs an email OR a phone (`contactMissing`);
    an internal address is never typed (`invalidEmail`); a phone whose address
    already exists is refused (`phoneInUse`) — never linked. If a concurrent add
    wins the race, the linked membership is deleted and `phoneInUse` returned.
  - Sign-in: one field "טלפון או אימייל" (a phone → its internal address).
    Forgot password with a phone (or the internal address): no mail, one line
    for every number — "ask your manager for a new login link".
  - Shown nowhere: staff list + dashboard card, shifts, time entries, global
    search, platform admin (incl. its search, by phone with or without dashes),
    profile, "my account", /join. `contactLabel` shows the phone instead.
  - Signup (`signupAction`) and the candidate invite refuse the domain.
  - **Done — forgotten password of a phone-only employee:** the manager sends a
    reset link from the staff screen ("שלח קישור לאיפוס סיסמה"). Only for an
    internal-address account whose ONLY business is this one, never an admin;
    same intent `staff.issue_login_link` (output `reset: true`), audited in
    `ai_log` without the link. `list_pending_logins` returns `resetUserIds` too.
  - Done — "יציאה" asks for confirmation on the profile and "My account"
    screens (phone-only wording: ask the manager for a link). No auto sign-out
    in code; check the hosted project's Auth → Sessions (timebox / inactivity
    should stay off).
  - Open (medium) — a removed phone-only employee can't be re-added by phone
    (the account still exists → `phoneInUse`); same if the first-login flag
    failed to save (logged only).
  - Open (medium) — any business admin can probe whether a phone has an account
    (`phoneInUse`) and can CLAIM a phone first (its internal account then
    belongs to their business; the real employer gets `phoneInUse`). With email
    the owner can reclaim via "forgot password"; with a phone nobody can. Needs a
    decision (accept / operator tool to release a number / SMS verification).
  - Open (low): two simultaneous phone-only adds of the same number to the SAME
    business can both fail and leave the account with no membership.
  - Open (low): signing in by phone works only for accounts added WITHOUT email;
    an employee with email + phone signs in with the email.
  - Open: self-signup STRAIGHT against GoTrue (not through the app) can still
    create an address in the domain. It cannot take over anything: the add
    refuses an existing address (`phoneInUse`), so the worst case is one phone
    blocked until an operator deletes that account. Closing it fully needs a
    Supabase "Before User Created" auth hook (a decision), or the domain's
    address check in `packages/auth`.
  - Open: `staff.binael.co` must have NO mail server (MX), so no mail to these
    addresses is ever delivered.
  - One phone = one internal account: the same person in a second business
    needs a real email there (or a later "link existing employee" flow).
- **Staff redesign: done** (#32). No
  migration, no logic or permission change. The staff tool now has the other
  tools' structure: one section at a time from the URL (`tools/staff/nav.ts`:
  none = Employees, `?view=add`, `?view=roles`) and a floating bar
  (`StaffBar`, teal) built exactly like the shifts bar: ☰ menu ("Roles", the
  occasional screen, like suppliers behind the orders ☰) + Employees / Add.
  A member card shows Admin/Member once (the pill); chips list only extra roles.
  The bar is the shared `FloatingBar` (#52). `FullScreen` split into `MembersScreen` / `AddScreen` /
  `RolesScreen` + `shared.tsx` (header, link panel + `useLoginLink`, pending
  list). The built-in roles are SHOWN as "מנהל" / "עובד" (`useRoleLabel`); their
  STORED names stay "Admin" / "Member" (the DB resolves "Member" by name).
- **Platform admin as a tool: built, not merged** (branch `feat/admin-tool`).
  `/tools/admin` (system tool, not in the registry / catalog / app_instances),
  shared floating bar in blue (☰ "רענון הנתונים" · משתמשים · עסקים · 🔍), a
  chip in the tools row + the profile row for platform owners only (decoration;
  the page is the gate). `/profile/admin` → owners are redirected, everyone else
  404. ARCHITECTURE.md #62. No migration.
- **Platform admin 2: built, not merged** (branch `feat/admin-tool-2`, on top
  of `feat/admin-tool`). ☰ "סקירה" (counts; week/month = last 7/30 days) and
  "יומן פעילות" (last 100 `platform_admin.*` ai_log rows); block / unblock per
  user = a GoTrue ban (`ban_duration`), refused for yourself and for
  `platform_admins`, audited before the change. ARCHITECTURE.md #61. No migration.
- **Account deletion (request + 30 days to cancel): built, not merged** (branch
  `feat/account-deletion`, on top of `feat/admin-tool-2`). The request is
  `app_metadata.cortex_deletion_requested_at` (service role), password
  re-checked, audited. **Open:** the real deletion job after 30 days — planned in
  ARCHITECTURE.md #63, not built. No migration.
- **Email change: done** (#51). GoTrue's confirmed email change; `/confirm`
  type=email_change returns to My account. Tested end to end with real
  mailboxes, both directions; the Hebrew "Change Email Address" template is
  saved in Supabase (ARCHITECTURE.md #69). No migration.
- **Platform admin screen: done** (#30).
  No migration, no `packages` change. ARCHITECTURE.md #46.
  - `/profile/admin` ("ניהול מערכת"): the page calls `requireSession()` then
    `loadPlatformOverview`, which checks `isPlatformOwner` on the caller's own
    client FIRST and only then reads with the service client; not an owner →
    `notFound()`. The profile shows the row only to owners (decoration; the
    page is the gate).
  - Users tab: email, name, registered, last sign-in, active businesses with
    role names (Admin/Member shown translated), search by name/email/business.
    Businesses tab: every active org (child orgs show their parent) with members
    and roles.
  - "Send login link": the staff rule (`tools/staff/login-link-core.ts`
    `checkLoginLinkTarget` + `mintLoginLink`, now exported and shared) with gate 1
    = platform owner; the org is the account's own pending-password org;
    candidate accounts are left out (the recruiter's flow). Every attempt is
    written to `ai_log` (`platform_admin.issue_login_link`, actor's active org,
    target id + outcome, never the link), BEFORE the mint for an eligible target:
    no audit row → no new token. The list's button is a hint computed from the
    loaded rows (paged past PostgREST's 1000-row cap); the action re-checks.
  - To use it: a row per owner in `public.platform_admins` (service role / SQL
    editor only; the table is sealed to clients).
- **Security 2: done** (#28); the three migrations are applied (DB Migrations run
  #10) and both triggers were checked against the live DB. ARCHITECTURE.md #45.
  - `20261208000001`: trigger on `auth.users` — a password change (any path,
    incl. GoTrue `PUT /user`) drops `cortex_pending_password_org` and
    `cortex_must_set_password`. Known limit (review): a single GoTrue call that
    sets the password AND writes app_metadata (admin update with both, or
    `PUT /user` with password + new email while email confirmations are off) can
    write the old flags back — the app never does that; any future "reset + flag"
    must be two calls.
  - `20261208000002`: guard on `candidates.candidate_user_id` — API roles may
    only set it NULL → the account bound to the row; no re-point, no clear.
  - `20261208000003`: one-off redaction of old login links in `ai_log`.
  - `createOrganizationWithFirstAdmin` / `createChildOrgWithMember` use the
    password rule (no more "≥6").
  - `verify-invite-candidate.ts` gains cases f–i (flags + binding, email edit,
    steering guard, password-change trigger); needs the migrations locally.
  - `verify-child-org.ts`, `verify-admin-private-read.ts` and
    `verify-platform-owner.ts` now create their users with a password that meets
    the rule (`NEW_USER_PASSWORD = "Test1234"`); seeded users still sign in with
    the seed's `"123456"` (`SEED_PASSWORD` — set before the rule, sign-in is not
    re-checked).
  - Open (low): a deleted candidate record whose id is re-used by a recruiter's
    INSERT (explicit id) passes the guard for the old account's binding. Answers
    stay RLS-gated and a resend also checks the child org's parent; closing it in
    the DB needs the recruiter's active org, which the DB does not know.
  - Review fix: the invite binds `row.id` (canonical, from the DB) instead of the
    caller's id string, so an uppercase UUID can't fail the guard.
- **PR 4 (auth security): done** (#25). No migration. Touches `packages/auth` and
  `packages/cortex-core` (approved by the lead maintainer, for these items only).
  ARCHITECTURE.md #44.
  - Candidates "send again": the candidate account gets the SAME two flags as a
    staff account at provisioning (links flag = its child org; must-set). A
    resend needs the links flag and the account's only membership in that org;
    the flag is re-read after the mint (race). After the candidate saves a
    password both flags are gone → "already chose a password" message in the
    card. Choosing a password is now mandatory for candidates (no skip).
  - Resend mints the link for the linked ACCOUNT's own email, not the record's
    editable email (before, editing the card's email to someone else's address
    would have produced a login link to that person's account).
  - The account is BOUND to its record: `app_metadata.cortex_candidate_record =
    <record id>` (service role, at provisioning, never cleared). A resend needs
    it to equal the record — `candidates.candidate_user_id` is writable by any
    recruiter through PostgREST, so without the binding a recruiter could point a
    record at a pending STAFF account (any org) and mint a link for it (found in
    review). Staff accounts are never bound.
  - Open (needs a migration — owner's call): a DB guard so `authenticated`
    cannot set/change `candidate_user_id` (it also steers `candidates.answers`);
    a trigger on `auth.users` that drops both flags when the password changes
    outside the app (a signed-in user can call GoTrue's `PUT /user` directly);
    redacting links in `ai_log` rows written before this PR.
  - Open: a candidate who comes back later goes through `requireSession` →
    `/set-password?required=1` without `next`, so after saving they land on Home,
    not the questionnaire. The packages/db invite harness has no cases for the
    new gate.
  - `ai_log`: an intent can list `redactInLog` keys; the data-layer stores
    `[redacted]` in their place (input and result). `staff.issue_login_link`
    and `candidates.invite` redact `link`. Rows written before this PR still
    hold old links (single use, 1-hour expiry) — not cleaned.
  - `addMemberToOrg` returns `created: boolean`; staff `add_member` flags only
    when `created` (the earlier "does the email exist?" pre-check is gone).
  - The password rule moved to `packages/auth/src/password-policy.ts`
    (re-exported by the app's `lib/password-rules.ts` from the
    `@platform/auth/password-policy` subpath, so client bundles don't pull in the
    server seams); `signUpWithNewOrganization`
    uses it instead of "≥6", and maps GoTrue's `weak_password` to
    `invalidPassword` → the app's single "too weak" message.
  - Not changed (out of scope): `createOrganizationWithFirstAdmin` and
    `createChildOrgWithMember` still check ≥6 (their passwords are generated);
    `packages/db` harnesses and seed still use 6-char passwords.
  - Candidates invited BEFORE this PR have no flags → "send again" is refused
    for them (secure default); they can use "forgot password".
- **PR 3 (password rules): done** (#23). No migration.
  - One rule, `lib/password-rules.ts`: ≥8 chars, an uppercase and a lowercase
    English letter, a digit (symbols optional) — the Supabase project policy.
    Checked live in the form and again in the server action for signup,
    `/set-password` (incl. the forced staff mode) and My account.
  - `components/PasswordRules.tsx`: the live checklist (green ✓ per met rule).
    Save is enabled only when every rule is met and the two fields match
    (signup has a single field).
  - One message for a weak password everywhere: `password.weak` (also for
    GoTrue's `weak_password`). The old per-screen 6-character keys are gone.
  - `PasswordInput`: the eye is inside the field again — `.interactive` sets
    `position: relative` (unlayered CSS beats the `absolute` utility), so the
    positioning moved to a wrapper span.
  - Random temp passwords (staff add, candidate invite) get `Aa1` appended
    (`satisfyPasswordPolicy`) so the policy never refuses them; the staff dev
    temp password is now `Temp1234`.
  - Note: the `@platform/auth` signup seam now uses the same rule (PR 4).
- **PR 2 (staff login link over WhatsApp): done** (#21). No migration.
  - Staff tool: after "add member", a panel with "Send on WhatsApp" (`wa.me`
    with a ready Hebrew/English message) and "Copy link"; in the list, an
    employee with no password yet gets a "no password yet" chip and a "send
    login link again" button. Intents `staff.issue_login_link` and
    `staff.list_pending_logins` (`tools/staff/login-link-core.ts`).
  - "No password yet" flag: `app_metadata.cortex_pending_password_org = <org>`
    (`lib/pending-password.ts`), set by `add_member` only for an account it
    CREATED (checked before the add + only membership + never signed in);
    cleared when a password is chosen (`/set-password` and My account, through
    `lib/pending-password-server.ts`), in a safe order: clear the flag → void any
    outstanding link (mint and discard a recovery token; on `/set-password` this
    is done on EVERY save, so a retry still voids) → set the password. The flag
    is NEVER restored (a restore could race a parallel save); on any failure the
    employee stays signed in on the form and retries ("too weak" gets its own
    message). `same_password` on `/set-password` = success (already saved).
  - TWO flags: the LINKS flag above (cleared BEFORE the save, for security) and
    `app_metadata.cortex_must_set_password` (set with it, cleared only AFTER a
    save succeeds). `requireSession` redirects on EITHER, so a rejected or
    failed save keeps the employee on `/set-password` (which, when forced, shows
    "Sign out" instead of "skip"). The must-set flag grants nothing — it only
    redirects. While set, `requireSession` sends every app
    entry to `/set-password?required=1` (no skip).
  - Who may get a link (ARCHITECTURE.md #42): the actor holds `members.manage`
    in the ACTIVE org; the employee is an active (not removed) member there, has
    no other membership,
    carries the flag for THIS org, and is not an admin. The flag is re-read after
    the token is minted (race). Otherwise: "they sign in with their own details".
  - The link is `/join?token_hash=…` (a recovery OTP; no email is sent). `/join`
    only shows a Continue button — the token is redeemed on the tap, so a chat
    app's link preview can't use it up. If someone is already signed in on the
    device, it shows "signed in as X" with "sign out and continue" and does NOT
    use the link. Valid once, for the project's OTP expiry (Supabase default
    1 hour); "send again" makes a new one.
  - Accounts added before this PR have no flag, so no link for them.
  - Done in PR 4: the link is no longer stored in `ai_log` (`redactInLog`).
  - Open: the candidates invite link goes straight to `/confirm` (GET) and has
    the same link-preview risk; move it to `/join`-style later.
  - Open: `staff.list_pending_logins` makes several calls per member; batch later.
  - Done in PR 4: `addMemberToOrg` returns `created: boolean`, so "created, not
    linked" no longer depends on a lookup made before the add (no race).
- **PR 1 (forgot password + My account): done** (#20). No migration.
  - `/forgot-password` (public, `(auth)` layout), linked under the login
    password field. Calls `resetPasswordForEmail` with
    `redirectTo = <this deployment>/confirm`, and ALWAYS answers "if the email is
    registered, we sent a link" (no account enumeration).
  - `/profile/account` (row "My account" in the profile's Account section):
    change password — the current password is verified with a real sign-in for
    the session's own email before `updateUser` — and sign out.
  - Every password field (login, signup, set-password, My account) is the one
    shared `components/PasswordInput.tsx`, with an eye button to show / hide.
    Success lines (password updated, reset link sent) are green with a ✓,
    the same recipe as the red error block.
  - **Dashboard setup needed (not in code):** the hosted project's *Reset
    Password* email template must link to
    `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery` (the default
    `{{ .ConfirmationURL }}` goes through GoTrue's `/verify` and comes back
    without a `token_hash`, which `/confirm` cannot use), and every deployment's
    `/confirm` must be in *Redirect URLs* (production + the Vercel preview
    pattern). Mail delivery still uses Supabase's built-in sender until SMTP
    is wired.

### Shifts

- **Shared floating bar: merged** (#43).
  `components/floating-bar/FloatingBar.tsx` (pill, ☰ menu, divider, segments,
  search, accent) draws the shifts, staff, orders and training bars; same
  look, and the ☰ menu closes on a tap outside / Escape everywhere (orders and
  training had a scrim that could not). ARCHITECTURE.md #52.
  - **Shopping: merged** (#45): both
    shopping bars and their rows use the shared parts at the `lg` size; same look
    and behaviour.
  - **Tasks: merged** (#46): ☰ is a regular menu — "סינון" / "תצוגה" swap the segments (the
    filters, or list / week). Next: the tools without a bar.

- **Auto-install for added employees: done** (#42). Adding a member in the shifts tool also installs
  the tool on their home screen in that org (service client, no duplicate,
  best-effort). An employee with no tools sees "המנהל עוד לא חיבר אותך לכלים".
  No migration, no `packages` change. ARCHITECTURE.md #51.

The `shifts` tool (`apps/cortex/src/tools/shifts/`). Stage 1: positions,
employees in the tool, weekly shifts, staffing requirements, Home card. Stage 2:
availability.

- **Stage 2 (availability): DONE** (#12; migrations `20261028000005`–`10`
  applied, #14). Parts: 1 access for every member (manager screens / the
  employee's own week / "not in the tool"); 2 tables; 3 the employee's marks
  (can / can't / prefer, from a choice sheet); 4 the built-in questions; 5 the
  manager's availability table by shift + answers sheet; 6 week settings
  (deadline, close now, reopen for everyone or one employee); 7 the manager's
  own questions (never deleted, only turned off); 8 Home card line. Default
  deadline: the Thursday before the week, 18:00 (Asia/Jerusalem); the employee
  is offered the next two weeks still open. A manager who is also in the tool
  gets "Mine". The deadline is enforced in tool code, not RLS (accepted risk,
  see apps/cortex/README.md).
- Open after stage 2: a grid view of the table (people × shifts); cancelling a
  personal reopen (only "move the until" today); a close-then-reopen before the
  default deadline reads as "open", not "reopened" (would need a column).
- **Stage 3 (manual scheduling + publishing): built, in review** (DB: PR #68,
  migrations applied; screens: PR #70, plan `docs/shifts-stage3-plan.md`).
  Parts: 1 personal space screen, "left" / "return" (the tool leaves / returns
  to the employee's home, ARCHITECTURE.md #72), the new-members banner; 2 the
  "Schedule" tab ("Positions" moved to ☰), "create from the regular shifts" (a
  copy, decision 8), the day view; 3 changes for this week only (people needed,
  name and hours, delete, one-off shift); 4 assigning by position with each
  person's availability (★ prefer, ✕ can't — allowed) and shift count, change
  position, remove; 5 two non-blocking alerts (missing people, assigned despite
  "can't") with a summary, a list that jumps to the shift and a dot on the day,
  and "Publish to employees" (asks first when there are alerts; no back to
  draft in the pilot); 6 the employee's "My schedule" (their default): only
  published weeks, a weekly grid or a list, who is on a shift (names only, from
  `users(id, display_name)`), and the submission strip. After the preview
  check (8 fixes): "Shifts" became the weekly board (assigned/needed per cell,
  paging, a cell opens the day; the "Schedule" tab folded into it), the regular
  shifts moved to ☰, a "no need set" warning with a direct fix, the employee's
  request in the assign sheet, quieter "+ assign" on a full position, an
  outlined "+" for "can't", empty cells (not "0") in "My schedule", and
  "Send to employees on WhatsApp" after publishing.
- Open after stage 3: a unique index on `shift_schedule_shifts (schedule_id,
  template_id)` so the DB itself prevents a double copy (needs a migration);
  specific error texts for "left" / "already on the shift" (new codes in the
  shared `cortex/actions.ts`); the after-pilot list in the plan (copy from last
  week, min/max and double-shift alerts, "by employee" view, "updated" mark
  after publishing, shift lead). Notifying the employee in the app (published /
  changed after publishing; bell, Home-card dot, later push) is OUT of stage 3:
  it depends on a shared notifications layer for all tools (a `notifications`
  table + the shell's bell — today demo data only), its own topic. For the
  pilot: "Send to employees on WhatsApp" on a published week (a ready text +
  a link to "My schedule" on that week).

### Shopping lists

Lists for any purpose (home, office, event), shared by a small group, not an
org. Build order: 1 personal list (create, items, check off, delete), 2 sharing
by invite link, 3 memory (past items suggested again), 4 location reminder.

Decided: **one list = one small ROOT organization**, created with
`createOrganizationForCurrentUser` (no parent). Not a child org as in the
candidates invite flow: a child org is read by its parent's members, so the
owner's workplace would see their home list. Stage 2 "invite" = a membership in
the list's org. The org's name is `<list name> · <6 random chars>` to pass the
per-user duplicate-name guard; the user sees the list name stored in the table,
not the org's name. See ARCHITECTURE.md #38.

- **1 (tables): DONE** (#15). Migration `20261028000001` (`shopping_lists`,
  `shopping_list_items`) applied.
- Decided (invite links, PR 1/5, #40): who may rename or delete a whole list.
  Only a holder of `members.manage` in the list's org (its creator is the org's
  admin), enforced in the `shopping_lists` UPDATE / DELETE policies. Items stay
  open to every member. Migration `20261215000002` (renamed from
  `20261210000001` so it sorts after #55's migration; applied with the DB
  Migrations workflow). Proven by
  `verify-shopping-list-manager-sql.ts` (Postgres only): 15/18 without the
  migration, 18/18 with it. `verify-shopping-list-manager.ts` (supabase-js)
  has not been run yet. See ARCHITECTURE.md #55.
- Decided (stage 1 screens): after "create", the app creates the list's org,
  installs the tool there, switches to that org and lands in the new list.
- Open: one screen that gathers all of a user's lists in one place. Today each
  list is reached by switching to its org.
- Decided: deleting a list = delete the list and its items, THEN hide its org
  (`hideOrganizationForCurrentUser`, a soft delete), in that order — hiding does
  not cascade to tool rows.
- Note for stage 2: hiding an org is refused when it is the user's last org or
  when it has other members (then only "leave" is possible).
- **1 (registration): DONE** (#15). Tool registered in both runtimes,
  `shopping.create_list` (root org + tool install + list, compensating on
  failure), catalog seed `20261028000002` applied.
- **1 (screens, part 1): DONE** (#15; stage 2 replaces it with "My lists"). `/tools/shopping`: in a list's org it
  shows the list name; in any other org "no list here" + "new list", whose modal
  runs `shopping.create_list` and switches to the new org.
- **1 (screens, part 2 — items): DONE** (#15). The list screen: items to buy,
  then the checked-off ones; the circle ticks / unticks, ✎ edits inline, ✕ is a
  two-tap delete; a floating bar adds name + quantity.
- **1 (screens, part 3 — ☰ menu): DONE** (#15; stage 2 moves ☰ into the bar). Rename list (the list's name
  only, never the org's) and delete list. `shopping.delete_list` first
  pre-checks the two hide refusals (last org / other members) so a refusal
  leaves the list intact, then deletes the list (items cascade), then hides the
  org, then a full load to "/" falls back to the user's first org. If the hide
  still fails after the pre-check passed, the list is already gone and the
  screen says the org must be hidden from the Organizations screen.
- **1 (screens, part 4 — Home card): DONE** (#15). Stage 1 complete; migrations
  `20261028000001` and `20261028000002` applied.
- **2 (stage 2): IN REVIEW** (`feat/shopping-stage-2`, PR to `main`).
  - Floating bar on a list: ☰ (rename / list type / delete), ＋ (the bar becomes
    the add row), 🔍 (search), ✓ (show / hide bought). Fixed: the add field was
    crushed (`max-w-md` = 16px here, since `md` is also a spacing step).
  - "My lists": every list the user is in, across all their orgs; a list opens in
    place (`?list=<id>`), no org switch; items A–Z. Its own bar: 🔍 and 🏷.
    ARCHITECTURE.md #40.
  - Home card = "My lists" in small: up to 4 lists (most left to buy first), a
    row opens its list, ＋ creates one.
  - Personal list types (name + colour token), a list's type, filter by type.
    Migration `20261123000001` applied. ARCHITECTURE.md #41.
    Fixed after it went live: creating a type failed with "no permission" — the
    code sent `id`, but `authenticated` may INSERT only (owner_id, name, color,
    position); the DB now makes the id and the code reads it back. The local
    check missed it (most likely its stand-in for Supabase's default grants
    gave more than production). A duplicate name is now
    checked on the server too, with its own message. "My lists" shows its bar
    even with no lists yet. The 🏷 filter row wraps its chips onto more lines
    instead of scrolling sideways (the last chip was cut off at the ＋).
  - Manage types: ☰ on the "My lists" bar → "Manage types" — every one of my
    types, each with rename / recolour and delete (after a confirmation).
    Deleting a type drops it from the lists that carried it (FK cascade on the
    links); the lists stay, without a type. A name another type has → "You
    already have a type with this name" (checked on the screen and the server).
    No migration: the column grants of `20261123000001` already allow UPDATE of
    (name, color, updated_at) and DELETE, owner-only by RLS.
  - Stage 3, item memory: typing in the add row (2+ characters) offers up to 5
    names the user already has on ANY of their lists, bought ones included,
    above the row (the bar itself unchanged). Names that start with the text
    first, then a later word that does; inside each, most used then most
    recent. A pick fills the name only (quantity varies). Not offered: the
    exact text typed, or an item still to buy on this list. NO migration —
    read from the existing items (`shopping.item_suggestions`, under RLS), so a
    DELETED item is forgotten; a lasting history would need its own table.
  - Clear bought: ☰ in a list → "Clear bought items" (disabled while nothing
    is bought) → a confirmation with the count → every checked item of the
    list is deleted (`shopping.clear_bought`, one DELETE under the same RLS as
    deleting one item); the items to buy stay. No migration.
  - Faster "My lists" / Home card: `shopping.list_lists` no longer reads every
    item row to count them. On the server (`list-summaries-logic.ts`, the
    per-user RLS client) one read returns the lists with two embedded PostgREST
    counts — `total` and `to_buy` (`checked = false`). Measured with test1, 5
    lists × 30 items: 5 rows / 0.8 KB in 1 request instead of 155 rows / 56 KB
    in 2. It also removes a silent cap: the old read stopped at the API's
    row limit (Supabase's default is 1000), so a user with more items saw wrong counts. No migration.
    Still reading every item: the item memory (`shopping.item_suggestions`,
    when a list opens) — it needs the names.
  - Polish review (phone, he/en, light/dark, long names, many items): fixed —
    a long quantity no longer hides the item name or runs off the screen; the
    item row's tick target is the full row (it was 24px); ✎ / ✕ name their
    item for screen readers; a long type name no longer cuts the count on "My
    lists"; the form modal is announced as a dialog. Noted, NOT changed (they
    change behaviour or design): server actions run one after another, so the
    types (🏷, ☰, colour stripes) appear ~1–2 s after the lists and the bar
    changes shape; "Couldn't load" has no retry; small tap targets (bar and
    filter 32px, Home ＋ 28px, ✎ / ✕ 36px); dialogs and the ☰ menu don't
    move or trap focus; while a list loads the bar shows "Bought 0"; Hebrew
    names in the English UI are reordered ("QA 3 מהירות" — needs `dir="auto"`
    and an alignment decision); a long item name is visible only in edit; the
    midnight theme's scrim is weak; skeletons announce nothing; Escape doesn't
    cancel the inline item edit; an armed "Delete?" never disarms.
  - Polish 2 (from that list): "Couldn't load" now has "Try again" (lists,
    a list, the Home card — there it does not open the tool); dialogs and the
    ☰ menu move focus inside, trap Tab and give it back on close; ☰ moves by
    arrows / Home / End and closes on Escape; while a list loads the bar shows
    "Bought" with no number and a screen reader hears "Loading…"; Escape
    cancels the inline item edit; an armed "Delete?" takes focus and disarms
    after 5 s or a tap elsewhere.
  - Logic tests: `smoke:shopping` (apps/cortex, the same tsx + in-memory db
    harness as `smoke:inventory`; no new package, CI unchanged — run by hand).
    Lists, items, tick, counts, types (incl. a duplicate name), memory, clear
    bought. Not covered: RLS / grants / cascades and the create / delete
    orchestration against Supabase.
  - Bar v2 (A + C from `explore/shopping-bar`): the bar never changes shape.
    ＋ (add, with the item memory) and 🏷 (types filter) open a row ABOVE the
    bar, the button stays lit; 🔍 opens the search field at the TOP of the
    screen. One at a time (the screen holds the mode); switching or closing
    drops the search text / type filter, and ✕ / Escape give the focus back to
    the bar button. The bar is there from the first frame (also while the list
    itself loads, as a disabled placeholder); ☰ / 🏷 wait disabled for the
    types; the bought count keeps its room. Bar and row buttons, chips, menu
    items and suggestions are at least 44px. A failed types RE-read keeps the
    last types.
  - Open: hiding list orgs from the org switcher (a shell change); sharing a
    list by invite.
  - Invite links, PR 3/5 (database core): MERGED (#41). Table
    `invite_links` (no direct access) and the functions `create_invite_link`,
    `get_public_invite`, `join_invite_link`, `revoke_invite_link`,
    `remove_org_member`; one ticketed exception in the role guard (Member only,
    join only); invite codes kept out of `ai_log`. Migrations `20261215000004`
    and `20261215000005` (with `20261215000003`; renamed from `20261211…` to sort
    after the last applied migration), applied with the DB Migrations workflow.
    Tested on a throwaway local Docker
    Postgres (`verify-invite-links-sql.ts`, every migration from zero):
    106/106 after the second review round (the backfill and its 13 checks
    were removed: nothing to mark). No UI, no pages. ARCHITECTURE.md #64.
    - Second review round (#41): `organizations.kind` (`general` /
      `shopping_list`), set only at creation (`createOrganizationForCurrentUser`
      option; `shopping.create_list` passes `shopping_list`), never changed
      after (a trigger, the service key included). Links only for a
      `shopping_list` org, standalone kept as a second layer. No backfill:
      the live database (checked read-only) holds no shopping list at all,
      so every existing org stays `general`; each new list org is born
      `shopping_list`. ai_log also hides any free-standing 32-character code;
      the one-off rewrite of stored ai_log rows was dropped.
    - Review fixes (#41): links only for a standalone org (no parent, no
      children); the tool must still be installed at join; removing a member
      also drops their tool installs there; ai_log redaction walks every depth
      (any field named *code*, `/i/` and `%2Fi%2F`); caller checks use the
      existing `auth_user_has_permission` (a small copy remains only to ask
      about another person, by decision).
    - PR 4/5 (the page and the join): MERGED (#48).
      `/i/<code>` shows "<inviter> invited you to the list '<list>'" through
      `get_public_invite` only; one line for every dead link; signed out →
      sign in / sign up with `next=/i/<code>`; signed in → "Continue",
      "signed in as X", sign out. Opening the page never joins. The join is a
      server action (identity from getCurrentUser, not requireSession: a
      newcomer has no org) calling `join_invite_link` as the user; success sets
      the active-org cookie and opens `/tools/shopping?list=<id>`; every dead
      link (unknown / cancelled / expired / used / inviter without the right)
      gets the one "no longer valid" line, on "Continue" too; only "last
      manager" and "cannot join" have their own. Not an intent, so nothing reaches `ai_log`
      (the trigger stays the second lock). Tests:
      `smoke:invite-links` (36) and `verify:invite-join` on a throwaway
      Docker Postgres (28). ARCHITECTURE.md #65.
    - Review fixes (#48): "Already joined? Open the list" sends
      `mode=memberOnly` and the server calls only the read-only
      `open_invite_as_member` (migration `20261215000006`, renamed from `20261211000003`): a
      member gets the list, anyone else the one "no longer valid" line; it
      can never join or use a link. The service worker never caches `/i/…`
      or any address with `next`. The code does reach Vercel's request logs
      (cannot be prevented; single-use, 7 days). Second round: one line for
      every dead link on "Continue" as well; `open_invite_as_member` checks
      exactly what join's member path checks (standalone, kind, tool
      installed). Tests: smoke 45, Docker 42.
    - PR 5/5 (sharing screens): MERGED (#52). In the
      list's ☰ menu, for holders of `members.manage` in the list's org:
      "Invite" (only when the org is a `shopping_list`; `create_invite_link`;
      WhatsApp or copy), "Open links" (expiry + cancel, by link id; the code
      never leaves the database), "List members" (display names, "Remove"
      for non-managers), rename and delete. Plain members: "Leave list"
      (`leave_list_org`: not a manager, someone else stays; allowed even when
      it is their only org). No "leave" for a manager or the last member; a
      manager is told to remove the others, then delete the list. Rename /
      delete also check `members.manage` on the server (`requireListManager`)
      before writing; #40's policies refuse them in the database. **#40's
      migration must be applied BEFORE `20261215000004` and every later join
      migration.** If the sharing function is MISSING in the database, the
      menu is today's (rename, clear, delete), with no error; any other
      failure gives the short menu (no rename / delete). A list that is no longer readable shows
      "You no longer have access". Every intent takes a LIST id (or a link
      id); the server reads the org under RLS. Migration `20261215000007`
      (renamed from `20261212000000`): `list_open_invite_links`, `revoke_invite_link_by_id`,
      `get_org_member_names`, `leave_list_org`. Tests: `smoke:shopping-share`
      and `verify:shopping-share` on a throwaway Docker Postgres WITH #40's
      migration (`scripts/local-pg-with-pr40.sh`): 33 and 59. ARCHITECTURE.md #57.
    - Follow-up (branch `fix/invites-join-stay-in-space`, no migration): the
      join no longer sets the active-org cookie — a list is never the active
      org (decision of the shell chat). The joiner stays in their own space;
      the list opens in place (#40), and shopping is installed in the
      joiner's current space (best effort) so the list can be found again.
      Someone whose only org is the list lands in it (nothing to guess).
      Review fixes: install only into a `general` active org; an old
      `shopping_list` cookie is cleared (or pointed at the first `general`
      org) so the joiner is back in their space; no `general` org → no
      install; only "Continue" does any of it — "Already joined?" writes
      nothing; Next redirect errors are re-thrown (`unstable_rethrow`). The
      rule is `lib/join-space.ts` (`planJoinSpace`, smoke-tested). ☰
      shows a dimmed loading row where "Invite" will be while the sharing
      answer loads. ARCHITECTURE's duplicate numbers fixed: invite links
      #54 → #64, invite page #56 → #65 (applied migrations keep their old
      notes). ARCHITECTURE.md #65.
    - Known edge: a former admin who returns while no OTHER `is_admin`
      assignment exists in the org (the inviter holds `members.manage` through a
      non-admin role) is refused with `invite_returning_last_admin`; nothing is
      saved.
    - Next: kind `training_plan` comes from the training chat (with the
      training tool's own invite work); training plan orgs stay `general`
      until then.
    - Open: hiding `shopping_list` orgs in the org switcher (reads `kind`;
      a `packages/auth` change).
    - Open (found in PR 5 review, not built): someone who leaves their ONLY
      org (they came by a link) lands on `/no-organization`. That screen says
      "You have no organization — ask an administrator to add you", has no
      way forward (no "create a list", no sign-out) and its own comment still
      calls it "unreachable today". It needs a real next step.
    - Joining a business by link (ARCHITECTURE.md #68): a request the
      manager approves. PR 1 — database (migration `20261216000001`:
      `invite_links.purpose`, `org_join_requests`, eight functions; harness
      `verify:org-join-sql`). PR 2 — the `/i/<code>` page for a business link
      ("request sent, waiting for the manager"). PR 3 — the staff tool's
      "Join link" section (WhatsApp / copy / QR / cancel / new) and pending
      requests (approve / reject).
    - Open: listing an org's open links (for a "manage links" screen); `guest`
      mode; a tool other than `shopping` (needs its target check and preview
      name).

### Personal training

The `training` tool: a personal workout plan with training days and exercises.
Build order: 1 manual plan (plan, days, exercises), 2 live workout screen,
3 history, 4 goals, 5 AI.

Decided: **one plan = one small ROOT organization**, created with
`createOrganizationForCurrentUser` (no parent), the same model as the shopping
lists (ARCHITECTURE.md #38). Every row
of the tool's tables carries the plan's `org_id`; sharing a plan later (a coach,
a training partner) = a membership in the plan's org.

- **1 (tables): IN PROGRESS** (`ccr-1108186f-py7eqp`). Migration
  `20261028000003` (`workout_plans`, `plan_days`, `plan_exercises`) and
  `20261028000004` (`app_definitions` row for `training`) are NOT applied yet:
  dry-run + apply via the DB Migrations workflow after merge. (Verified present
  in the DB on 2026-11-19.)
- **1 (screens, part A): IN PROGRESS** (`claude/cortex-training-stage1`). Tool
  files + i18n, `fitness` stub removed. `/tools/training`: in a plan's org it
  opens that plan (name + empty state); elsewhere "My plans" (`training.list_plans`
  — every plan in an org the user is an active member of). "New plan" (name,
  description, workouts per week) runs `training.create_plan` (root org + tool
  install + plan, compensating on failure) and switches to the new org. Home
  card: the active plan or "Create plan".
- **1 (screens, parts B + C): IN PROGRESS** (same branch). Floating bar = the
  orders bar's ☰ + 🔍 (search filters the current screen's list); the ☰ menu
  holds New plan, My plans, Rename, Delete plan. `training.delete_plan` is
  owner-only, refuses (plan intact) on last org / other members, then deletes
  the plan (days and exercises cascade) and hides the org — shopping's order.
  Plan screen: editable name/description/frequency + training days (add with
  name + strength/cardio, edit, delete, move up/down). Day screen: exercises
  (name, sets, reps text, target kg, rest seconds, notes; add/edit/delete/move)
  with an "N exercises · M sets" summary. Home card adds the day count.
  Reorder = the full id list, `sort_order` = index.
- Not in stage 1: workout logs, history and goals tables (stages 2–4).
- Known gap (ARCHITECTURE.md #55): `workout_plans` UPDATE / DELETE are open to
  every member of the plan's org (`training.delete_plan` is owner-only in the
  app only). Today the owner is the only member. Close it in the database, as
  shopping did (`20261215000002`), before a plan can be shared.

## Decisions and why

Settled. Here because the reasoning is not visible in the code; without it the
next session will relitigate and land elsewhere.

- **`can_grant` is narrower than `can_read`/`can_write` on purpose:** restricted
  only, `access='grant'` only. No `'org'` branch — the whole tree already reads
  those rows, so a grant on one is a no-op that only mints dead rows in a security
  table. No owner branch — `can_read`'s `private` branch has no grant branch at
  all, so a grant on a `private` row could never fire for anyone; and `visibility`
  is immutable, so a `private` row cannot be upgraded to `restricted` to share it.
  A row meant to be shared is born `restricted`.

- **`members.manage` was NOT split into `members.manage_admins`.** With the
  escalation trigger, a permission gating "may assign admin roles" could never
  fire: assigning an `is_admin` role already requires holding one, and any holder
  has every permission via `auth_user_has_permission`'s `r.is_admin` branch. It
  would be granted-but-unenforceable — the exact defect `users.view` was deleted
  for.

- **The escalation trigger's bootstrap exemption is STRUCTURAL, not "service_role
  is trusted".** It fires only when an org has ZERO `membership_roles` rows,
  because in such an org nobody can hold a role and there is no question to ask.
  It is provably one-shot, and DELETE coverage is what proves it — returning an
  org to zero requires deleting its admin rows, which the same trigger blocks. The
  two halves lock each other. Honest limit: the secret key can re-arm it by
  emptying an org. Not a new hole — such a caller could just `UPDATE roles.is_admin`.

- **The trigger also exempts referential cleanup:** a row whose PARENT is already
  gone. You cannot revoke a role from a membership that no longer exists. The
  two-parent check is not defensive noise — a cascade from `organizations` hides
  both parents, from `users` only the membership, from `roles` only the role.
  Neither branch alone covers all three. Measured, not reasoned.

- **The `CortexDb` adapter resolves its RLS-scoped client PER OPERATION, not
  once.** The adapter is baked into a process-global registry that outlives a
  request, so a fixed client would serve the first caller's JWT to the next
  caller — a cross-request identity leak. `service_role` is a shared stateless
  client and is fine to hold.

- **`AUDIT_TABLES` is a closed allowlist; the default route is the RLS client.** A
  new table added without classification KEEPS enforcement and fails loudly. The
  unsafe path (service_role) is the one you opt into by name.

- **`runIntentAction` takes `(intentName, input)` and NOTHING else.** It builds
  `ctx` from `requireSession()` itself. The missing parameter IS the defence: a
  client-supplied `orgId` means the user states their own tenant, and the
  mandatory `ai_log` row would record an identity the user chose.

- **Every page calls `requireSession()` itself; the `(app)` layout provides
  chrome only.** A layout guard was rejected: Next layouts do not reliably re-run
  on client-side navigation, so it would fire once and then be trusted — the same
  failure as trusting the proxy.

- **`is_admin` is not a read superpower.** `can_read` never checks it. Layer 3 is
  "what may you do"; layer 4 is "which row". Confirmed by eye: five rows in one
  org, admin1 sees three, not five.

## How things are proven

A passing harness is not the same as a working feature. This distinction matters
more than any individual guarantee.

**PROVEN THROUGH THE REAL PATH — a browser, a cookie session, PostgREST, RLS:**
`auth_user_can_read`. Five rows sit in `inventory_items`, all in Organization A:
2 × `visibility='org'`, 1 × `private` owned by user1, 1 × `private` owned by
admin1, 1 × `restricted` with no grant. Signed in as user1: three rows. Signed in
as admin1: three rows, with a different third. Nobody sees the `restricted` row —
including its owner. Confirmed by eye, 17 Jul. Also: `requireSession()` reading
memberships through RLS; login; sign-out.

**PROVEN ONLY BY HARNESSES CONNECTING TO POSTGRES DIRECTLY — never once through
PostgREST as an authenticated client.** A review verified this and extended it:
seven of eight row-level-access guarantees are exercised only via direct-pg
impersonation or `service_role`: `is_member_of_tree`, `can_write`, `can_grant`,
`shell.grant_access`/`revoke_access`, `record_grants`' sealing and its
subject-in-tree trigger, `groups`/`group_members` composite FKs, the tool-row
immutability trigger. The role-escalation guard is the partial exception:
`membership_roles` writes DO go through real PostgREST-authenticated clients in
`verify-last-admin`, `verify-add-member` and `verify-platform-owner` — but for the
last-admin/RBAC path, not for the guard's own escalation cases. This is exactly
where a missing table privilege and a policy violation look identical, and where
`SECURITY DEFINER`'s `auth.uid()` resolution goes untested.

**BUILT BUT NEVER EXECUTED OUTSIDE A HARNESS:** `record_grants` — zero rows
anywhere; `shell.grant_access` has never been called by application code.
`groups`/`group_members` — zero rows. `can_write`/`can_grant` — created, wired to
nothing; no write policy exists.

**NOT BUILT:** the Cortex write path — `add_product`/`update_quantity` return
"unavailable" by design, because `authenticated` holds no INSERT/UPDATE on
`inventory_items`. The real RBAC checker — `defaultAssertPermissions` only asserts
the app is registered and `userId` is non-empty. Self-service signup.

## Open findings — the work queue

From a full inventory of the users/auth/DB surface, 17 Jul. Each is a fact with a
source. Nothing here is fixed.

**NEEDS A DECISION — touches my-platform, the asset:**

E. `createOrganizationWithFirstAdmin`: the `membership_roles` grant at
   `packages/auth/src/index.ts:529` runs as `service_role` while the authorization
   check (`isPlatformOwner`) runs as the acting user. This is the add-member
   identity split, still live. It is currently harmless only because that row is
   the new org's first assignment and the escalation trigger's bootstrap exemption
   covers it — i.e. it is saved by an exemption, not by a check. SUSPECTED; verify
   before acting.

**HARNESS INTEGRITY — no migration needed:**

F. `verify-record-grants.ts` proves the subject-in-tree trigger with
   `error !== null` only (`:319`, `:327`, `:333`, `:382`). An FK or CHECK violation
   would satisfy it. This is the trap this repo documented — "did it throw"
   measures the schema, not the guard — in a harness written after documenting it.
   Same weakness, milder, in `verify-messages.ts:133/142`,
   `verify-groups.ts:198-214`, `verify-last-admin.ts:163/173`,
   `verify-platform-owner.ts:191/198`, `verify-org-tree.ts:214`.

G. `holdRoleAs()` in `verify-can-read.ts` and `verify-can-write-grant.ts` seeds
   post-bootstrap role assignments via `set local role service_role`, bypassing the
   `membership_roles` RLS write policy the real authenticated path must pass. The
   headers admit it. The escalation trigger is still satisfied honestly.

**CONFIRMED CLEAN — recorded so nobody re-checks:**

- The `anon` / `authenticated` grant surface — queried directly against the
  production catalog this session (`aclexplode(relacl)`). `anon` holds only
  `MAINTAIN` on the core tables: a PG17 privilege covering VACUUM/ANALYZE/REINDEX
  that reads and writes NOTHING — it is NOT DML — plus a deliberate `SELECT` on
  `permissions` (`20260608000001`, the landing-page health check). There is NO DML
  granted to `anon` ANYWHERE. `authenticated` holds SELECT-only on `organizations`
  / `users` / `roles` / `role_permissions` / `memberships`; the only client DML is
  on `membership_roles` and `messages`, both behind real write policies.
  `app_definitions` carries only `anon | MAINTAIN` — an asymmetry, not a hole. (This
  retires the former "anon holds DML on 7 tables" / "app_definitions untightened" /
  "20260605000002 header is a lie" findings: all three were inferred from migration
  DDL and are FALSE. The header was merely STALE — "anon granted nothing" was true
  when written; `20260608000001` added the `permissions` SELECT three days later.)
- Every `className` in `apps/cortex` resolves to a defined token. 243 match lines
  scanned; colour and typography are closed sets; no raw `text-<size>` anywhere.
- No `userId`/`orgId`/`instanceId` used for a data operation originates from a
  client argument, URL param, form field, or hardcoded tenant.
- No TypeScript type contradicts the live schema.
- All 18 `SECURITY DEFINER` functions: `search_path=""`, correct volatility,
  `deleted_at`-aware on BOTH `memberships` and `organizations`.
- `auth_user_can_access_role` is used in exactly one place (`role_permissions`
  SELECT) and nowhere as a role-holding authorization check.
- RLS is enabled on all 17 public tables. Exactly two have zero policies:
  `platform_admins` and `record_grants` — both intended, both with no client grants.
- The OR-bypass shape survives in no policy. The two remaining ORs (`memberships`,
  `users`) are self-row, not bypasses.

## Known debts — flagged, deliberately deferred

1. `apps/cortex/src/cortex/apps.ts` holds 19 manifests in code, while
   `app_definitions` is a table for manifests with 0 rows. Two sources of truth
   for one manifest. A manifest declares intents, and intents are functions — so
   the manifest is code. Either the table is seeded from code at startup (a
   projection), or it is dead weight. Decide in step 7.

2. The inventory manifest declares `permissions: ["org.read","org.write"]` and
   `roles: ["owner","manager","employee"]`. NONE exist: `public.permissions` holds
   exactly one row — `members.manage` (`roles.manage` was deleted in
   `20260717000004`; see Resolved debts) — and roles are per-org data with no
   global names. It declares `defaultVisibility` but still no `recordTypes`/`defaultGrants`,
   which the access model is built to consume. The server data-layer passes no
   checker, so this is latent: a real RBAC checker would fail every call for a
   reason unrelated to permissions.

3. add-member is broken in production. `origin/main` writes `membership_roles` with
   the service client; the escalation trigger now rejects it. It fails closed and
   rolls back — an outage of that one feature, not corruption. The fix is on
   `feat/cortex-shell`, pushed to origin but never merged to main.

4. Seed accounts exist on the remote with a shared known password, including the
   sole platform owner (`owner@platform.test`). The `SUPABASE_SECRET_KEY` was
   exposed in a chat and never rotated. Rotate everything at once, before a single
   real user exists.

5. `docs/Cortex-SubApp-Standard.md` §2 and §6 are dead: §2 mandates a per-tool
   `schema.sql` (deleted; the migration is the single source of truth); §6 lists
   `instance_id` as mandatory (gone; branches are child organizations). A tool
   built from the Standard today is born with both mistakes. Fix BEFORE the next
   tool — step 7 rewires the existing tool, it does not build a new one.

6. Commit `56549e1` carries the message "tighten client grants on Cortex tables
   and future public tables" but contains step 5's content
   (`20260717000003_role_escalation_guard.sql` and `verify-role-escalation.ts`).
   `19df092` carries step 5's message. The two subjects are swapped. No content was
   lost. Not fixed: the history is pushed and a rebase over 60+ commits is a bigger
   risk than a wrong label. Recorded so nobody hunts for the escalation migration
   under the wrong subject.

7. `public.users` still grants INSERT/DELETE to `authenticated` at the table
   level (the deferred my-platform debt in `20260717000001`), denied by RLS
   alone. UPDATE is narrowed: `20261020000001` revokes table-level UPDATE and
   grants only `display_name`, with an own-row policy.

## Resolved debts

- `roles.manage` was a DEAD permission — seeded in `20260605000001` but checked
  NOWHERE (`auth_user_may_assign_role` gates on `is_admin` OR holding-the-role, and
  never reads `role_permissions`). RESOLVED by `20260717000004`, pushed & verified
  against the production catalog: `public.permissions` now holds exactly ONE row,
  `members.manage`. `verify-role-escalation.ts` failed 29/1 before the migration and
  passed 30/0 after — non-vacuity proven. It was the third instance of the
  `users.invite` / `users.view` dead-permission defect and, like both, survived
  earlier sweeps because it was searched for BY NAME. `members.manage` is now the
  only live permission in the system.
- inventory `apps/cortex/src/tools/inventory/logic.ts` and `Ctx.instanceId`
  (`packages/cortex-core/src/types.ts`) scoping reads by `instance_id`, a column
  that no longer exists — RESOLVED by step 7a. `instance_id` was demoted to
  audit-only: `Ctx.instanceId` is now nullable audit metadata, explicitly "never a
  scoping key", and `logic.ts` scopes by `org_id`. `logic.ts`'s own header now
  states the debt is paid, not deferred.

## Standing rules

- One source of truth. No parallel lists. (Burned three times.)
- Prompts stay small: one prompt, one stable change.
- Risk-scaled checks: DB/auth/permissions -> typecheck + lint + full DB
  harnesses. Visual-only -> typecheck.
- Migrations are forward-only. Never edit an applied migration; supersede it.
  Precedent: `20260610000003`.
- Run the Supabase CLI from `packages/db`, NEVER from the repo root. Running it
  from the root creates a stray `supabase/` directory that makes `db push` see
  zero local migrations and propose `migration repair` — which would mark 17
  healthy migrations as reverted. This has already happened twice.
- Every harness must be proven non-vacuous: mutate the thing under test,
  confirm the expected assertions fail, restore.
- RLS is the enforcement point. `service_role` is not a substitute for it.
- `42501` is raised BOTH by a missing table privilege AND by an RLS policy
  violation. Asserting the code alone proves nothing; check the message.
- A NOT NULL constraint can raise where an authorization check was meant to.
  "Did it throw" measures the schema, not the guard.
- Run a new harness against the PRE-change state first. A green-only run hides
  assertions that pass in both states.
- `globals.css` makes typography and colour closed sets (`--text-*: initial`,
  `--color-*: initial`). A class outside the set does not error — it inherits.
  Eight dead type classes shipped that way.
- Grep for the SHAPE, not the name. A hardcoded identity was found by grepping
  `DEV_CTX`; an identical one in another file had no name and was missed.
  `roles.manage` survived two permission deletions for the same reason.
- The catalog is the truth; a header is a photograph. Three migration headers
  have now been found asserting things the catalog contradicts.
- Cortex's harnesses cannot reach the remote: `db-guard.ts` refuses non-local
  writes. Any claim about remote state must come from a real query, not from a
  local stack that happens to be fully migrated.
- A finding must be sourced from a CATALOG QUERY (`aclexplode(relacl)`,
  `pg_policies`, `pg_proc.prosrc`), never inferred from migration files. A migration
  grants a privilege; a later one may narrow it, and neither header says so. Of the
  four findings in the last "ready to fix" queue, THREE were read off migration DDL
  and were FALSE (the anon-DML / app_definitions / stale-header trio). This is the
  "catalog is the truth; a header is a photograph" rule, applied to findings too.
