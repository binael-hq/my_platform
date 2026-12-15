-- =============================================================================
-- Migration: The Cortex `shifts` tool — `shift_schedule_requirements` (stage 3)
-- =============================================================================
--
-- How many people each shift of a weekly schedule needs, per position — a copy
-- of shift_requirements (stage 1) made when the schedule is created, editable
-- for that week ("this Friday we need 4 waiters, not 3"). Same shape as
-- shift_requirements: one row per (shift, position), count 1–99, a position not
-- needed has no row.
--
-- Same-org and same-schedule guarantees via COMPOSITE foreign keys:
--   (schedule_shift_id, org_id, schedule_id) → shift_schedule_shifts
--       ON DELETE CASCADE — deleting the shift (or the whole schedule) removes
--       its requirements; schedule_id is pinned to the shift's real schedule,
--       so the read policy below can trust it.
--   (position_id, org_id) → shift_positions  ON DELETE RESTRICT — a position
--       used in a schedule can NOT be deleted (as in stage 1; the app explains).
--
-- READ: the usual org rule AND the schedule is visible to the reader (EXISTS
-- on shift_schedules, under its own draft rule — 20261217000002).
-- WRITE: shifts.manage, owner pinned, immutability trigger — as stage 1/2.
--
-- Does NOT touch anon or service_role. Alters no other table.
-- =============================================================================

create table public.shift_schedule_requirements (
  id uuid primary key default gen_random_uuid(),

  owner_id uuid not null references public.users (id),
  org_id   uuid not null references public.organizations (id) on delete cascade,

  visibility text not null default 'org'
    check (visibility = 'org'),

  schedule_id       uuid not null,
  schedule_shift_id uuid not null,
  position_id       uuid not null,

  required_count smallint not null
    check (required_count between 1 and 99),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint shift_schedule_requirements_shift_fk
    foreign key (schedule_shift_id, org_id, schedule_id)
    references public.shift_schedule_shifts (id, org_id, schedule_id) on delete cascade,
  constraint shift_schedule_requirements_position_fk
    foreign key (position_id, org_id)
    references public.shift_positions (id, org_id) on delete restrict,

  -- One count per position per shift.
  constraint shift_schedule_requirements_shift_position_key unique (schedule_shift_id, position_id)
);

comment on table  public.shift_schedule_requirements                is 'Cortex Shifts tool — people needed per position in one shift of a weekly schedule (stage 3). Copied from shift_requirements, editable for that week. Readable when the schedule is (drafts: shifts.manage only); written only with shifts.manage.';
comment on column public.shift_schedule_requirements.required_count is 'How many people in this position the shift needs (1–99). A position not needed has no row.';

create index shift_schedule_requirements_org_id_idx      on public.shift_schedule_requirements (org_id);
create index shift_schedule_requirements_owner_id_idx    on public.shift_schedule_requirements (owner_id);
create index shift_schedule_requirements_schedule_id_idx on public.shift_schedule_requirements (schedule_id);
create index shift_schedule_requirements_position_id_idx on public.shift_schedule_requirements (position_id);
-- (schedule_shift_id is already indexed by the leading column of shift_position_key.)

alter table public.shift_schedule_requirements enable row level security;

grant select, insert, update, delete on public.shift_schedule_requirements to authenticated;

create policy "read requirements of shift schedules you can read"
  on public.shift_schedule_requirements for select to authenticated
  using (
    private.auth_user_can_read('shift_schedule_requirements', id, org_id, owner_id, visibility)
    and exists (
      select 1 from public.shift_schedules s
      where s.id = shift_schedule_requirements.schedule_id
    )
  );

create policy "insert shift schedule requirements you may manage"
  on public.shift_schedule_requirements for insert to authenticated
  with check (
    private.auth_user_can_write('shift_schedule_requirements', id, org_id, owner_id, visibility)
    and owner_id = (select auth.uid())
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create policy "update shift schedule requirements you may manage"
  on public.shift_schedule_requirements for update to authenticated
  using (
    private.auth_user_can_write('shift_schedule_requirements', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  )
  with check (
    private.auth_user_can_write('shift_schedule_requirements', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create policy "delete shift schedule requirements you may manage"
  on public.shift_schedule_requirements for delete to authenticated
  using (
    private.auth_user_can_write('shift_schedule_requirements', id, org_id, owner_id, visibility)
    and private.auth_user_has_permission(org_id, 'shifts.manage')
  );

create trigger shift_schedule_requirements_immutable_fields
  before update on public.shift_schedule_requirements
  for each row
  execute function private.enforce_tool_row_immutability();
