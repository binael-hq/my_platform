-- =============================================================================
-- TEST-ONLY stub of Supabase Storage's tables, for the throwaway Docker Postgres
-- that scripts/local-pg/run.sh builds. NEVER a migration, never run on a real
-- database.
--
-- The bare supabase/postgres image has the `auth` schema but not `storage` (the
-- Storage service creates it on a full stack). Two migrations (20261020000002,
-- 20261023000001) insert a bucket and add policies on storage.objects, so the
-- replay needs these three objects to exist. Only the columns those migrations
-- touch are here.
-- =============================================================================
create schema if not exists storage;

create table if not exists storage.buckets (
  id                 text primary key,
  name               text not null,
  public             boolean default false,
  file_size_limit    bigint,
  allowed_mime_types text[]
);

create table if not exists storage.objects (
  id        uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name      text,
  owner     uuid
);
alter table storage.objects enable row level security;

create or replace function storage.foldername(name text)
returns text[]
language sql
immutable
as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1];
$$;

grant usage on schema storage to anon, authenticated, service_role;
