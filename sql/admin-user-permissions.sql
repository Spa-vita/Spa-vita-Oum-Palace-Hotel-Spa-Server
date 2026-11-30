-- Per-module admin permissions (jsonb on admin_users).
-- Run in psql / SQL Editor after supabase-admin-tables.sql.

alter table admin_users
  add column if not exists permissions jsonb not null default '{}'::jsonb;

-- Existing admins become full owners (do not overwrite already-set permissions).
update admin_users
set permissions =
  '{"dashboard":"manage","reservations":"manage","disponibilites":"manage","chambres":"manage","finance":"manage","users":"manage"}'::jsonb
where permissions = '{}'::jsonb;
