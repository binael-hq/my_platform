-- =============================================================================
-- Migration: The Cortex `shifts` tool — `shift_schedule_shifts` (stage 3)
-- =============================================================================
--
-- The real shifts of ONE weekly schedule, on real dates. Created as a COPY of
-- the regular shifts (shift_templates) when the manager creates the schedule,
-- then editable FOR THIS WEEK ONLY: name, hours, delete, or a one-off shift.
-- The template is never changed from here, and changing a template later never
-- changes an existing schedule (it is a copy — agreed).
--
--   schedule_id, week_start — the schedule (composite FK below). week_start is
--                 a copy of the schedule's, kept so the DB itself can refuse a
--                 date outside that week (check below) — the same composite-FK
--                 trick stage 1/2 use for same-org links.
--   shift_date  — the real date. Must fall inside the schedule's week.
--   template_id — which regular shift it was copied from; null = a one-off
--                 shift. Stage 2's availability is stored PER TEMPLATE, so this
--                 is how the app knows what the employee marked for this shift.
--                 If the template is deleted later, ONLY this column empties
--                 (`on delete set null (template_id)`, Postgres 15+; the
--                 project runs 17) — org_id, part of the same composite FK,
--                 stays.
--   name, start_time, end_time — as on shift_templates: end earlier than start
--                 = ends the next day; equal is refused.
--
-- "Changed for this week" is not stored: the app compares with the template.
--
-- Deleting the schedule deletes its shifts (cascade). Deleting a shift deletes
-- its requirements and assignments (their FKs, 20261217000004 – 05).
--
-- READ: the usual org rule AND the schedule row is visible to the reader —
-- an EXISTS on shift_schedules, which runs under that table's own policy, so a
-- DRAFT schedule's shifts are hidden from employees (20261217000002).
-- WRITE: shifts.manage, owner pinned, immutability trigger — as stage 1/2.
--
-- Does NOT touch anon or service_role. Alters no other table.
-- =============================================================================

create table public.shift_schedule_shifts (
  id uuid primary key default gen_random_uuid(),

  owner_id uuid not null references public.users (id),
  org_id   uuid not null references public.organizations (id) on delete cascade,

  visibility text not null default 'org'
    check (visibility = 'org'),

  schedule_id uuid not null,
  week_start  date not null,
  shift_date  date not null,

  template_id uuid,

  name text not null
    check (char_length(name) between 1 and 50),
  start_time time not null,
  end_time   time not null,

  created_at timestamptz not null default now(),
  -- The app sets it on every edit; base for the "updated" mark after the pilot.
  updated_at timestamptz not null default now(),

  constraint shift_schedule_shifts_has_length check (end_time <> start_time),
  constraint shift_schedule_shifts_date_in_week check (
    shift_date between week_start and week_start + 6
  ),

  constraint shift_schedule_shifts_schedule_fk
    foreign key (schedule_id, org_id, week_start)
    references public.shift_schedules (id, org_id, week_start) on delete cascade,
  constraint shift_schedule_shifts_template_fk
    foreign key (template_id, org_id)
    references public.shift_templates (id, org_id) on delete set null (template_id),

  -- Composite-FK target for requirements and assignments: pins their org AND
  -- schedule, so the child's schedule_id (used by its read policy) is true.
  constraint shift_schedule_shifts_id_org_schedule_key unique (id, org_id, schedule_id)
);

comment on table  public.shift_schedule_shifts             is 'Cortex Shifts tool — the shifts of one weekly schedule, on real dates (stage 3). Copied from shift_templates, editable for that week only. Readable when the schedule is (drafts: shifts.manage only); written only with shifts.manage.';
comment on column public.shift_schedule_shifts.week_start  is 'Copy of the schedule''s week_start (composite FK), so the DB can keep shift_date inside the week.';
comment on column public.shift_schedule_shifts.shift_date  is 'The real date of the shift. Inside the schedule''s week (Sunday..Saturday).';
comment on column public.shift_schedule_shifts.template_id is 'The regular shift it was copied from; null = a one-off shift. Emptied (only this column) if the template is deleted.';
comment on column public.shift_schedule_shifts.end_time    is 'Local end time. Earlier than start_time = ends the next day. Never equal to start_time.';

create index shift_schedule_shifts_org_id_idx      on public.shift_schedule_shifts (org_id);
create index shift_schedule_shifts_owner_id_idx    on public.shift_schedule_shifts (owner_id);
create index shift_schedule_shifts_schedule_id_idx on public.shift_schedule_shifts (schedule_id, shift_date);
create index shift_schedule_shifts_template_id_idx on public.shift_schedule_shifts (template_id);

alter table public.shift_schedule_shifts enable row level security;

grant select, insert, update, delete on public.shift_schedule_shifts to authenticated;

create policy "read shifts of shift schedules you can read"
  on public.shift_schedule_shifts for select to authenticated
  using (
    private.auth_user_can_read('shift_schedule_shifts', id, org_id, owner_id, visibility)
    and exists (
      select 1 from public.shift_schedules s
      where s.id = shift_schedule_shifts.schedule_id
    )
  );

create policy "insert shift schedule shifts you may manage"
  on public.shift_schedule_shifts for insert to authenticated
  with check (
    private.auth_user_can_write('shift_schedule_shifts', id, org_id, owner_id, visibility)
    and owner_id = (select auth.uid())
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create policy "update shift schedule shifts you may manage"
  on public.shift_schedule_shifts for update to authenticated
  using (
    private.auth_user_can_write('shift_schedule_shifts', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  )
  with check (
    private.auth_user_can_write('shift_schedule_shifts', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create policy "delete shift schedule shifts you may manage"
  on public.shift_schedule_shifts for delete to authenticated
  using (
    private.auth_user_can_write('shift_schedule_shifts', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create trigger shift_schedule_shifts_immutable_fields
  before update on public.shift_schedule_shifts
  for each row
  execute function private.enforce_tool_row_immutability();
