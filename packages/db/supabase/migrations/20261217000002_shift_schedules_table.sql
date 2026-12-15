-- =============================================================================
-- Migration: The Cortex `shifts` tool — `shift_schedules` (stage 3: schedule)
-- =============================================================================
--
-- One weekly SCHEDULE per (org, week). The manager creates it as a copy of the
-- regular shifts (templates), edits it for that week, assigns people, and then
-- PUBLISHES it. The schedule's shifts, requirements and assignments live in
-- three child tables (20261217000003 – 05), each carrying `schedule_id`.
--
--   week_start         — the week's SUNDAY, as in shift_weeks (stage 2).
--   status             — 'draft' | 'published'.
--   first_published_at — when it was first published (null while a draft).
--   last_published_at  — the latest publish. Kept now for the "updated after
--                        publishing" mark planned after the pilot; the app
--                        writes it on publish.
--
-- THE DRAFT RULE, IN THE DATABASE (not only on screen): a row is readable when
-- the usual org rule allows it (auth_user_can_read, as on every shifts table)
-- AND either the schedule is published OR the reader holds `shifts.manage`.
-- So an employee who calls the API directly still cannot see a draft. The
-- child tables read through this table (an EXISTS on shift_schedules, which
-- runs under this very policy), so a draft's shifts, requirements and
-- assignments are hidden by the same rule. No new security function.
--
-- Writes: `shifts.manage` only (managers), owner pinned on insert, the
-- immutability trigger from birth — the access model of stage 1/2
-- (20261008000001, 20261028000005). Employees never write here.
--
-- visibility is fixed to 'org': the draft rule above is the only audience rule
-- this table needs, and 'private'/'restricted' would silently change it.
--
-- Does NOT touch anon or service_role. Alters no other table.
-- =============================================================================

create table public.shift_schedules (
  id uuid primary key default gen_random_uuid(),

  owner_id uuid not null references public.users (id),
  org_id   uuid not null references public.organizations (id) on delete cascade,

  visibility text not null default 'org'
    check (visibility = 'org'),

  -- The week's Sunday.
  week_start date not null
    check (extract(dow from week_start) = 0),

  status text not null default 'draft'
    check (status in ('draft', 'published')),

  first_published_at timestamptz,
  last_published_at  timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- A published schedule always says when it was published.
  constraint shift_schedules_published_has_times check (
    status = 'draft' or (first_published_at is not null and last_published_at is not null)
  ),

  -- One schedule per week per org.
  constraint shift_schedules_org_week_key unique (org_id, week_start),
  -- Composite-FK target for the child tables: pins the child's org AND week.
  constraint shift_schedules_id_org_week_key unique (id, org_id, week_start)
);

comment on table  public.shift_schedules                    is 'Cortex Shifts tool — one weekly schedule per org (stage 3). A DRAFT is readable only with shifts.manage; a published one by the org tree. Written only with shifts.manage.';
comment on column public.shift_schedules.week_start         is 'The week''s Sunday (as shift_weeks.week_start).';
comment on column public.shift_schedules.status             is 'draft | published. Employees can read the schedule (and its shifts, requirements, assignments) only once published.';
comment on column public.shift_schedules.first_published_at is 'First publish. null while a draft.';
comment on column public.shift_schedules.last_published_at  is 'Latest publish. Base for the "updated after publishing" mark (after the pilot).';

create index shift_schedules_owner_id_idx on public.shift_schedules (owner_id);
-- (org_id is already indexed by the leading column of org_week_key.)

alter table public.shift_schedules enable row level security;

grant select, insert, update, delete on public.shift_schedules to authenticated;

create policy "read published shift schedules, or any with shifts.manage"
  on public.shift_schedules for select to authenticated
  using (
    private.auth_user_can_read('shift_schedules', id, org_id, owner_id, visibility)
    and (
      status = 'published'
      or private.auth_user_has_permission(org_id, 'shifts.manage')
    )
  );

create policy "insert shift schedules you may manage"
  on public.shift_schedules for insert to authenticated
  with check (
    private.auth_user_can_write('shift_schedules', id, org_id, owner_id, visibility)
    and owner_id = (select auth.uid())
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create policy "update shift schedules you may manage"
  on public.shift_schedules for update to authenticated
  using (
    private.auth_user_can_write('shift_schedules', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  )
  with check (
    private.auth_user_can_write('shift_schedules', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create policy "delete shift schedules you may manage"
  on public.shift_schedules for delete to authenticated
  using (
    private.auth_user_can_write('shift_schedules', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create trigger shift_schedules_immutable_fields
  before update on public.shift_schedules
  for each row
  execute function private.enforce_tool_row_immutability();
