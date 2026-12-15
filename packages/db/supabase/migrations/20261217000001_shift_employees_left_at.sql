-- =============================================================================
-- Migration: `shift_employees.left_at` — "left" instead of deleting (stage 3)
-- =============================================================================
--
-- Until now "remove from the tool" DELETED the employee's row, and with it
-- (cascade) their position links, submissions and availability marks. From
-- stage 3 an employee also has ASSIGNMENTS in weekly schedules, and deleting
-- them would erase past schedules (and the history the AI of stage 4 learns
-- from). So the manager marks the employee as LEFT instead:
--
--   left_at = null   → active: can be assigned, appears in the availability
--                      table and the counts (every existing row today).
--   left_at = <time> → left: not offered for new assignments, hidden from the
--                      tool's lists, but every old row stays — past schedules
--                      still show the name, marked "left".
--   "Return"         → left_at back to null.
--
-- The app removes the shifts tool from the employee's home screen on "left"
-- and puts it back on "return" (symmetric to ARCHITECTURE.md #51); that is
-- app code (service client on app_instances), not this migration.
--
-- Only a column is added. The existing update policy ("update shift employees
-- you may manage": shifts.manage) already lets the manager set it, and the
-- existing read policy lets the org read it. No policy, grant, trigger or other
-- column changes; every existing row gets null (= active), so nothing changes
-- for anyone until the app starts writing it.
--
-- A new migration, as always: 20261008000002 is applied and is not edited.
-- =============================================================================

alter table public.shift_employees
  add column left_at timestamptz;

comment on column public.shift_employees.left_at is
  'Stage 3: when the employee left the tool. null = active. Set by the manager ("left") instead of deleting the row, so past schedules, submissions and marks stay; null again = "return".';
