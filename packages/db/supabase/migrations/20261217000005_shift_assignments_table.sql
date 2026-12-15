-- =============================================================================
-- Migration: The Cortex `shifts` tool — `shift_assignments` (stage 3)
-- =============================================================================
--
-- An ASSIGNMENT: one employee, in one position, in one shift of a weekly
-- schedule. Written only by the manager. An employee NEVER writes here — not
-- even their own row; swaps (stage 5b) will go through tool code after an
-- approval, never through a direct employee write.
--
--   schedule_id, schedule_shift_id — composite FK to the shift; pins org AND
--                   schedule, so the read policy's schedule_id is true.
--                   Deleting the shift (or the schedule) deletes it.
--   employee_id  — composite FK to shift_employees (id, org_id). An employee
--                   who LEFT (left_at, 20261217000001) keeps the row, so past
--                   schedules stay whole. Only a HARD delete of the employee
--                   row (which follows a hard delete of the membership, i.e.
--                   a real account deletion) removes it, as with stage 2's
--                   submissions.
--   position_id  — composite FK to shift_positions, ON DELETE RESTRICT: a
--                   position used in a schedule cannot be deleted.
--   is_shift_lead — the shift's אחמ"ש. Planned for after the pilot; stored now
--                   (default false) so it needs no new migration.
--   source       — 'manual' | 'ai' | 'swap'. Always 'manual' in stage 3; ready
--                   for the AI (stage 4) and swaps (stage 5b).
--   assigned_by, assigned_at — who assigned and when. On insert the DB pins
--                   assigned_by to the caller.
--
-- RULES IN THE DATABASE:
--   * one employee = one position per shift: unique (schedule_shift_id,
--     employee_id).
--   * "only an employee who holds the position" is NOT a DB rule — it is checked
--     in tool code and on screen, so taking a position away from someone later
--     never deletes their past assignments (they are shown "no longer in this
--     position").
--
-- READ: the usual org rule AND the schedule is visible to the reader (EXISTS on
-- shift_schedules, under its own draft rule — 20261217000002). So after
-- publishing, everyone in the org sees every assignment (the whole schedule,
-- names only — the app reads names from users (id, display_name)); before it,
-- only shifts.manage.
-- WRITE: shifts.manage, owner pinned, immutability trigger — as stage 1/2.
--
-- Does NOT touch anon or service_role. Alters no other table.
-- =============================================================================

create table public.shift_assignments (
  id uuid primary key default gen_random_uuid(),

  owner_id uuid not null references public.users (id),
  org_id   uuid not null references public.organizations (id) on delete cascade,

  visibility text not null default 'org'
    check (visibility = 'org'),

  schedule_id       uuid not null,
  schedule_shift_id uuid not null,
  employee_id       uuid not null,
  position_id       uuid not null,

  is_shift_lead boolean not null default false,

  source text not null default 'manual'
    check (source in ('manual', 'ai', 'swap')),

  assigned_by uuid references public.users (id) on delete set null,
  assigned_at timestamptz not null default now(),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint shift_assignments_shift_fk
    foreign key (schedule_shift_id, org_id, schedule_id)
    references public.shift_schedule_shifts (id, org_id, schedule_id) on delete cascade,
  constraint shift_assignments_employee_fk
    foreign key (employee_id, org_id)
    references public.shift_employees (id, org_id) on delete cascade,
  constraint shift_assignments_position_fk
    foreign key (position_id, org_id)
    references public.shift_positions (id, org_id) on delete restrict,

  -- One employee fills ONE position in a shift.
  constraint shift_assignments_shift_employee_key unique (schedule_shift_id, employee_id)
);

comment on table  public.shift_assignments               is 'Cortex Shifts tool — one employee in one position in one shift of a weekly schedule (stage 3). Readable when the schedule is (drafts: shifts.manage only); written only with shifts.manage. Employees never write.';
comment on column public.shift_assignments.employee_id   is 'shift_employees row. A "left" employee keeps their assignments.';
comment on column public.shift_assignments.is_shift_lead is 'The shift''s אחמ"ש (after the pilot). Default false.';
comment on column public.shift_assignments.source        is 'manual | ai | swap. Always manual in stage 3.';
comment on column public.shift_assignments.assigned_by   is 'Who assigned (pinned to the caller on insert).';

create index shift_assignments_org_id_idx      on public.shift_assignments (org_id);
create index shift_assignments_owner_id_idx    on public.shift_assignments (owner_id);
create index shift_assignments_schedule_id_idx on public.shift_assignments (schedule_id);
create index shift_assignments_employee_id_idx on public.shift_assignments (employee_id);
create index shift_assignments_position_id_idx on public.shift_assignments (position_id);
-- (schedule_shift_id is already indexed by the leading column of shift_employee_key.)

alter table public.shift_assignments enable row level security;

grant select, insert, update, delete on public.shift_assignments to authenticated;

create policy "read assignments of shift schedules you can read"
  on public.shift_assignments for select to authenticated
  using (
    private.auth_user_can_read('shift_assignments', id, org_id, owner_id, visibility)
    and exists (
      select 1 from public.shift_schedules s
      where s.id = shift_assignments.schedule_id
    )
  );

create policy "insert shift assignments you may manage"
  on public.shift_assignments for insert to authenticated
  with check (
    private.auth_user_can_write('shift_assignments', id, org_id, owner_id, visibility)
    and owner_id = (select auth.uid())
    and assigned_by = (select auth.uid())
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create policy "update shift assignments you may manage"
  on public.shift_assignments for update to authenticated
  using (
    private.auth_user_can_write('shift_assignments', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  )
  with check (
    private.auth_user_can_write('shift_assignments', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create policy "delete shift assignments you may manage"
  on public.shift_assignments for delete to authenticated
  using (
    private.auth_user_can_write('shift_assignments', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create trigger shift_assignments_immutable_fields
  before update on public.shift_assignments
  for each row
  execute function private.enforce_tool_row_immutability();
