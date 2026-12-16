# Cortex

A phone-first **super-app** for running a business: one installable PWA (RTL
Hebrew, he/en) that hosts many small tools on a shared, multi-tenant,
permission-aware core. Built with Turborepo + pnpm, Next.js, and Supabase.

> The repository is still named `my_platform` for historical reasons. The earlier
> `apps/web` + `apps/mobile` platform was removed (ARCHITECTURE.md #34). It is
> recoverable from commit `4e356f2`.

## 📋 Current Status

- **Shell:** tab bar, AI sheet and urgency bell (placeholders), catalog,
  profile (status tags from the tools, name edit, photo upload, business card
  with a public page + QR), settings (language, theme, version), PWA install and
  offline shell.
- **Shell spaces (in progress — plan in `docs/shell-spaces-plan.md`):** the
  tools' floating bar keeps its side margin on narrow phones; its sections
  scroll inside it when they don't fit (ARCHITECTURE.md #73). No migration.
- **Spaces fan (in progress):** long-press Home opens the user's spaces on an
  arc around it: tap to switch, "+" to create, long-press a business to rename
  it; "Open a business" in Organizations opens the same panel
  (ARCHITECTURE.md #74). No migration.
- **Tool spaces (in progress):** long-press a tool word to choose which of your
  spaces it appears in; removing keeps the data; admin-only tools only where
  you are an admin (ARCHITECTURE.md #75). No migration.
- **Edit mode (in progress):** long-press a tool word or a Home window to drag
  the words and the windows into your own order, and hide windows with an eye;
  saved per user and per space on the device (ARCHITECTURE.md #76). No migration.
- **Store (in progress):** "+" in the tool row opens a simple store: grouped by
  category, one line per tool, "Add" into a space you choose, and a floating
  bar to filter, show what is installed (and remove it) or search
  (ARCHITECTURE.md #77). No migration.
- **"All tools" opens the store (in progress):** the bottom bar's "All tools"
  goes to the same store as "+", so there is one place to add tools. The old
  catalog page is no longer linked but not deleted yet (ARCHITECTURE.md #79).
  A tool installed in the chosen space has "Open" in the store: it switches to
  that space if needed and opens the tool (ARCHITECTURE.md #80).
- **Invite link when the app is already open (in progress):** the manifest's
  `launch_handler` moves an already-open installed app to the tapped `/i/` link,
  and the WhatsApp invite message adds a long-press → Open in Chrome hint
  (ARCHITECTURE.md #65). No migration.
- **Members' email/phone for the admin only (done — #55):** a
  co-member no longer reads other members' emails (a phone worker's address holds
  their phone). Migration `20261215000001` (applied) narrows
  `public.users` SELECT to id/name/photo and adds `get_org_member_contacts` for
  the org's admin; `staff.list_members` and `shifts.list_org_members` refuse a
  non-admin on the server (ARCHITECTURE.md #60). **Businesses only (in
  progress):** migration `20261215000008` (written, NOT applied yet) makes the
  function return nothing in a shopping list's or training plan's org, so their
  owner never gets the emails of people who joined by link.
- **Personal space for everyone (in progress):** every account always has one
  personal space (kind `personal`, one per user) that cannot be hidden or left —
  only account deletion removes it. Made at signup, when a manager adds an
  employee, on a first Google sign-in, and as a safety net on every app entry; a
  new employee lands in the business first. Migration `20261215000009`
  (written, NOT applied yet). ARCHITECTURE.md #66.
- **A list is not a space (in progress):** the org switcher shows only the
  personal space and businesses (kind `personal` / `general`), never a shopping
  list; a list is never the active org — a cookie naming one (or an org the
  user left) falls back to the personal space, on the server. No migration.
  ARCHITECTURE.md #70.
- **"You have no organization" safety net (in progress):** the screen offers
  "Create personal space" (the same `ensurePersonalOrganization`, identity
  alone) and "Sign out". No migration, no new permission. ARCHITECTURE.md #71.
- **Login lands with a full page load (in progress):** fixes "This page
  couldn't load" (React #310) when the landing redirects again on the server
  (e.g. a user with no org → `/no-organization`). ARCHITECTURE.md #78.
- **Set-password lands with a full page load; login keeps the email (in
  progress):** the password screen (`/join`, password reset) leaves the same
  way as login, and a wrong password on the login screen clears only the
  password. ARCHITECTURE.md #81. No migration.
- **Email confirmation enforced on the server (in progress):** with
  `NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED=true`, an account past its 7 days without
  confirming is refused by every page and action (joining by invite link
  included), not only by the screens — except confirming, resending the link
  and signing out. One gate: `lib/acting-user.ts`, guarded by a lint rule.
  Flag off: no change. No migration. ARCHITECTURE.md #67.
- **Back to `next` after sign-in (in progress — invites 2/5):** login, signup,
  fingerprint and "already signed in" honour `/login?next=<path>`; an account
  with no password yet goes to set-password carrying `next`. Checked only by
  `lib/safe-next.ts`; unsafe → `/` (ARCHITECTURE.md #53). No migration.
- **One floating bar (in progress):** shifts, staff, orders, training,
  shopping and tasks use one shared bottom bar (`components/floating-bar`, ARCHITECTURE.md #52); the ☰ menu
  now closes on a tap outside / Escape in every one of them.
- **Shifts auto-install (done — #42):** a member the manager adds to the
  shifts tool gets "משמרות" on their home screen by itself; an employee with no
  tools sees "המנהל עוד לא חיבר אותך לכלים" (ARCHITECTURE.md #51). No migration.
- **Passkeys (done — #38, off by default):** sign-in with fingerprint / Face ID
  through Supabase's beta passkeys — a login button, a one-time "add" offer and a
  device list in My account, all hidden unless `NEXT_PUBLIC_PASSKEYS_ENABLED=true`
  (ARCHITECTURE.md #50). No migration.
- **Continue with Google (done — #36, off by default):** on the first-login
  set-password screen an employee can link Google instead of choosing a password,
  and sign in with it later. Hidden until `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=true`
  (ARCHITECTURE.md #49). No migration.
- **Google fixes (done — #53):** a first Google sign-in with no account gets a
  personal space like a regular signup (it was stuck on "no organization"), and
  Google always asks which account (ARCHITECTURE.md #58). No migration.
- **Confirm email within 7 days (done — #54, off by default):** a new
  self-signup gets in at once, sees a reminder and a link by email, and after 7
  days must confirm before continuing. Phone employees, existing users and
  Google users are never asked. Hidden until
  `NEXT_PUBLIC_EMAIL_CONFIRM_ENABLED=true` (ARCHITECTURE.md #59). No migration.
- **Staff by phone + bulk (done — #33):** an optional Israeli mobile when adding
  an employee (WhatsApp opens a chat with them), and adding up to 20 employees at
  once (rows or a pasted list) with a WhatsApp link per employee. No migration.
- **Staff without email (done — #35):** an employee can be added with a phone
  only; they get an internal address (`<phone>@staff.binael.co`) that no screen
  shows, sign in with "phone or email" + password, and "forgot password" with a
  phone says to ask the manager for a new link (ARCHITECTURE.md #48). No migration.
- **Staff redesign (done — #32):** the staff tool has the other tools' layout
  — Employees / Add in a floating bottom bar with ☰ (Roles), like shifts, Hebrew role names
  ("מנהל" / "עובד"). Same logic and permissions. No migration.
- **Platform admin (done — #30):** a "ניהול מערכת" screen under the profile
  (`/profile/admin`), only for platform owners (`platform_admins`; everyone else
  gets a 404, checked on the server): all users (email, name, registered, last
  sign-in, businesses + roles, search) and all businesses with their members; a
  "send login link" for an account that has not chosen a password yet, under the
  staff rule (ARCHITECTURE.md #46). No migration.
- **Platform admin as a tool (in progress):** "ניהול מערכת" moves to
  `/tools/admin` — a system tool with the shared floating bar (blue: ☰ "רענון
  הנתונים" · משתמשים · עסקים · 🔍), a chip in the tools row and the profile row,
  both for platform owners only. Never in "+"; `/profile/admin` forwards owners
  and 404s everyone else (ARCHITECTURE.md #62). No migration.
- **Platform admin 2 (in progress):** ☰ adds "סקירה" (user / business counts,
  new this week / month, signed in this week, blocked) and "יומן פעילות" (what
  platform admins did); a user can be blocked / unblocked (a Supabase ban — no
  sign-in, sessions refused; never yourself or a platform admin; every action
  logged). ARCHITECTURE.md #61. No migration.
- **Account deletion (in progress):** "מחיקת חשבון" in "החשבון שלי" — a warning
  and the password, then a request with 30 days to cancel (sign in and press
  "ביטול המחיקה"). A manager of a business with other members is told the
  business stays. The admin tool shows who is waiting. The real deletion after
  30 days is only a plan (ARCHITECTURE.md #63). No migration.
- **Email change (done):** "שינוי אימייל" in "החשבון שלי" — the new
  address and the password; the email changes only after the link sent to the
  new address is opened. Not for employees added by phone. Tested end to end with
  real mailboxes, both directions (ARCHITECTURE.md #69). No migration.
- **Users (security 2, done — #28):** DB triggers so a password change by any
  path ends first-login links, and so a recruiter can't re-point a candidate
  record's account; old links redacted in `ai_log` (migrations applied —
  ARCHITECTURE.md #45).
- **Users (PR 4, done — auth security):** a recruiter can re-send a
  candidate's login link only until the candidate chooses a password (same two
  flags as staff; choosing a password is now mandatory for candidates), and the
  link always goes to the candidate account's own email; login links are never
  stored in `ai_log` (`[redacted]`); staff `add_member` knows from
  `addMemberToOrg` whether it really created the account (no race); the signup
  seam in `@platform/auth` uses the app's password rule and its "too weak"
  message (ARCHITECTURE.md #44). No migration.
- **Users (PR 3, done — password rules):** one password rule (≥8 and ≤72 bytes,
  uppercase + lowercase English letter, digit — matching the Supabase policy),
  now defined in `@platform/auth` (`password-policy.ts`), checked in the form and
  on the server for signup, set-password and My account; a live ✓ checklist
  under the field; one "weak password" message; the show/hide eye sits inside
  the field.
- **Users (PR 2, done — staff login link):** after a manager adds an
  employee in the staff tool, they get a one-time personal login link to send on
  WhatsApp (or copy); the employee taps it (`/join` → Continue), must choose a
  password, and lands on Home. A new account is flagged "no password yet"
  (`app_metadata`); while flagged, the manager can resend a link and every app
  entry goes to the mandatory set-password screen (ARCHITECTURE.md #42). No
  migration.
- **Users (PR 1, done):** "forgot password?" on the login screen
  (`/forgot-password` → emailed link → `/confirm` → `/set-password`; needs the
  Supabase reset-password email template to send a `token_hash` link — see the
  roadmap), and a "My account" screen in the profile (`/profile/account`:
  change password after checking the current one, sign out).
- **Auth & tenancy:** Supabase login, multi-org with org switching, RBAC
  (roles → permissions), row-level access (`visibility` + `record_grants`)
  enforced by Postgres RLS.
- **Tools** (`apps/cortex/src/tools/`): inventory, tasks (filters, week view,
  categories, urgency), notes, expenses, journal, staff, candidates (admin-only)
  + questionnaire, time entries, orders (suppliers, catalog with optional
  product prices, WhatsApp order),
  shifts (positions, employees, weekly shifts, staffing requirements, Home card
  with today's shifts; stage 2 in progress: open to every member — an employee
  marks (can / can't / prefer, from a choice sheet) and submits the next two open
  weeks, with their own bar (My submission / Shifts), the manager sees the availability
  table by shift and sets each week's deadline, closes / reopens it for everyone
  or one employee, and adds own submission questions; deadline default Thursday
  18:00 before the week; stage 3 in review, PR #70: the weekly schedule — the
  manager's "Shifts" tab is a weekly board (days × shifts, assigned/needed per
  cell, paging back and forward; the regular shifts moved to ☰), creates a week as a copy of the regular shifts, changes it for that week
  only, assigns people by position with their availability shown, sees two
  non-blocking alerts (missing people, assigned despite "can't"), publishes and
  sends the employees a WhatsApp message with a link;
  employees see only published weeks in "My schedule", their new default — a
  weekly grid with their shifts, who is on each shift (names only) and a
  submission strip; "left" / "return" replaces deleting an employee).
  shopping lists, stage 1 (personal lists: create, items, check off, rename,
  delete, Home card; each list in its own small root org; migrations
  `20261028000001` and `20261028000002` applied) — stage 2 in progress: "My
  lists" (every list the user is in, across their orgs; a list opens in place,
  no org switch; items A–Z; also the Home card), a floating bar on the list
  (☰ rename/type/delete, ＋ add row, 🔍 search, ✓ show/hide bought), and
  personal list types with a colour and a filter (migration `20261123000001`
  applied; creating a type fixed — it no longer sends `id`, which the column
  grants refuse), managed from ☰ on "My lists" (rename, recolour, delete).
  Stage 3 started: item memory — the add row suggests names already on my
  lists (no migration).
  "Clear bought items" in a list's ☰ menu (after a confirmation).
  "My lists" and the Home card read counts made by the database instead of
  every item row (no migration).
  Polish: "Try again" on a failed load, keyboard focus in dialogs and ☰,
  Escape cancels an item edit, an armed "Delete?" disarms by itself.
  Logic tests: `pnpm --filter @platform/cortex smoke:shopping` (in-memory, no DB).
  Bar v2: the floating bar keeps its shape — ＋ / 🏷 open a row above it, 🔍
  opens the search at the top; stable from the first frame; 44px taps.
  Polish review: long quantities and type names no longer hide text, a
  full-height tick target, named row actions; open findings in the roadmap.
  Invite links started (PR 1/5): only the list's manager may rename or delete
  a list, enforced in the database (migration `20261215000002`).
  Invite links, PR 3/5: the database core (links table, create / preview /
  join / revoke / remove-member functions, one ticketed role-guard exception);
  `organizations.kind` set at creation only (lists are `shopping_list`);
  migrations `20261215000003`–`05`; no UI. ARCHITECTURE #64.
  Invite links, PR 4/5: the page `/i/<code>` (public; opening it never joins)
  and the join on "Continue" (identity only, so a newcomer with no org can
  join; the list opens in place — since the follow-up fix the active org is
  NOT made the list, the joiner stays in (or, from an old list cookie, goes
  back to) their own general space and shopping is added there; no general
  space → nothing is installed). "Already joined?" (writes nothing)
  opens the list for members only and never joins (read-only function,
  migration `20261215000006`). ARCHITECTURE #65.
  Invite links, PR 5/5: sharing in the shopping list's ☰ menu — invite
  (WhatsApp / copy), open links with cancel by id, members with remove
  (managers only); "leave" for plain members while someone else stays (also
  from their only org); rename/delete for managers only, checked on the
  server too; the old menu if the sharing functions are missing; a calm "no
  longer have access" screen. Migration `20261215000007` (four functions).
  ARCHITECTURE #57. Follow-up: while the sharing answer loads, ☰ shows a
  dimmed "loading sharing options…" row where "Invite" will be.
  Joining a business by link (#68), PR 1 — database: one join link per
  business (same `invite_links` table, `purpose = org_join`, valid until the
  manager cancels it); "Continue" makes a pending request, never a membership;
  only a holder of `members.manage` in that business approves (same role as a
  manual add) or rejects. Migration `20261216000001`; Docker harness
  `verify:org-join-sql`. PR 2 — the `/i/<code>` page for a business link:
  "Continue" sends the request ("Request sent — waiting for the manager"); a
  member goes straight in; a phone account is asked to have the manager add
  them (`smoke:org-join`). PR 3 — the manager's screen in the staff tool (☰ →
  "Join by link"): WhatsApp / copy / QR, new / cancel link, waiting requests
  with approve / reject, and a banner on the employees screen
  (`smoke:staff-join`).
  Personal training: in progress, stage 1 (plans each in their own small root
  org: My plans, create, edit, rename, owner-only delete; training days and
  exercises with add/edit/delete/reorder; Home card with the day count).
- **Database:** 51+ migrations in `packages/db/supabase/migrations`, applied with
  the manual **DB Migrations** workflow (see below).
- **CI:** lint, typecheck and build on every push to `main` and every PR. There
  are no automated tests yet.

Detailed build order, decisions and open work: [`docs/Cortex-Roadmap.md`](./docs/Cortex-Roadmap.md).

## 🏗️ Project Structure

```
my_platform/
├── apps/
│   └── cortex/        The app: Next.js App Router PWA (shell + tools)
├── packages/
│   ├── cortex-core/   Engine: registry, runIntent data-layer, event-bus, contracts
│   ├── auth/          Authentication + RBAC helpers (Supabase)
│   ├── db/            Supabase client factories, migrations, seed/verify scripts
│   └── config/        TS configs, ESLint, Prettier, design tokens
├── docs/              Cortex standard, new-tool runbook, roadmap
└── .github/workflows/ ci.yml (checks) · db-migrations.yml (manual migrations)
```

## 🔁 How We Work

Development happens through **GitHub only**, usually in cloud Claude Code
sessions, often from a phone:

1. Each change goes on a **branch**, which becomes a **PR**.
2. CI must be green. The PR gets a **Vercel preview** URL to check on a phone.
3. **Merge to `main`** deploys to production.
4. Schema changes are applied deliberately with **DB Migrations**: dry run first,
   then apply.

Cloud Claude Code sessions run `.claude/hooks/session-start.sh` on startup. It
runs `pnpm install`, so `pnpm lint`, `pnpm typecheck`, `pnpm build` and the
smoke tests (`pnpm --filter @platform/cortex-core smoke`) work right away.

## 🚀 Running Locally (optional)

Requires Node ≥ 20.9 and pnpm 9.

```bash
pnpm install
# Put NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and
# SUPABASE_SECRET_KEY in apps/cortex/.env (see .env.example and apps/cortex/README.md)
pnpm --filter @platform/cortex dev     # http://localhost:3001
```

```bash
pnpm lint        # must pass
pnpm typecheck   # must pass
pnpm build       # should pass
pnpm seed        # seed dev test orgs/users (packages/db, uses the root .env)
```

## ⚙️ Continuous Integration

`.github/workflows/ci.yml` runs on every push to `main` and every PR targeting
`main`:

```
pnpm install --frozen-lockfile  →  pnpm lint  →  pnpm typecheck  →  pnpm build
```

No secrets and no live database are involved: these are static checks only.
`pnpm-lock.yaml` is committed, and CI installs with `--frozen-lockfile`.

### Database migrations (manual workflow)

`.github/workflows/db-migrations.yml` applies `packages/db/supabase/migrations`
to the Supabase project from GitHub, with no local machine needed. It **only runs
manually**: Actions → **DB Migrations** → Run workflow (also from the GitHub
phone app).

- `apply` unchecked (default) → **dry run**: shows applied vs. pending
  migrations and changes nothing.
- `apply` checked → `supabase db push` applies the pending migrations.

The job runs in the `production` GitHub Environment (Settings → Environments):
required reviewers = shivi586 and the repo owner, deployment branches = `main`, and the three
secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`
stored as **environment** secrets. Any collaborator can start a run, but it waits
for a reviewer's approval. It never runs on push or merge, so a schema change can't
ship by accident. See ARCHITECTURE.md #33.

**Who deploys:** shivi586 is the lead maintainer and merges to `main` (which is
the production deploy) and approves migration runs; the repo owner (Moti-Eli) can
too. Every change still goes through a PR with a green CI and a Vercel preview;
branch protection on `main` requires the CI check, not a human approval. See
ARCHITECTURE.md #39.

## 🔐 Secrets & Environment

- Cortex reads three variables: `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` (server-only,
  never `NEXT_PUBLIC_`).
- **Production:** Vercel project → Settings → Environment Variables.
- **Migrations:** GitHub repository secrets (above).
- **Cloud Claude Code sessions:** the environment's settings, with **dev** keys
  only.
- `.env` files are gitignored and never committed.

## 📚 Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md): architectural decisions and reasoning (#27+ is Cortex)
- [docs/Cortex-SubApp-Standard.md](./docs/Cortex-SubApp-Standard.md): the tool contract
- [docs/Cortex-New-Tool-Runbook.md](./docs/Cortex-New-Tool-Runbook.md): how to add a tool
- [docs/Cortex-Roadmap.md](./docs/Cortex-Roadmap.md): status, decisions, open work
- [apps/cortex/README.md](./apps/cortex/README.md): app setup, env, phone testing
- [packages/db/README.md](./packages/db/README.md) and [SCHEMA.md](./packages/db/SCHEMA.md): migrations and schema
- [CLAUDE.md](./CLAUDE.md): instructions for AI sessions

## 🛠️ Tech Stack

Turborepo + pnpm · TypeScript (strict) · Next.js 16 (App Router) + React 19 ·
Tailwind CSS v4 · TanStack Query · zod · Supabase (Postgres + RLS + Auth) ·
Vercel · GitHub Actions · ESLint · Prettier · Husky + Commitlint

## 📝 License

Private project. All rights reserved.
