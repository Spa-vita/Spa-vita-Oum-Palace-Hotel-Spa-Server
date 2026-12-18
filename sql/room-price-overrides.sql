-- Seasonal (period) price overrides, keyed by catalog room id (rooms.id).
-- Overlaps are allowed: for a given night, the override with the latest updated_at wins.
-- Run in psql / Supabase SQL Editor.

create table if not exists room_price_overrides (
  id uuid primary key default gen_random_uuid(),
  room_id text not null,
  start_date date not null,
  end_date date not null,            -- inclusive
  price_amount integer not null check (price_amount > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Idempotent upgrades for databases created from an older schema.
alter table room_price_overrides
  add column if not exists updated_at timestamptz;

update room_price_overrides
set updated_at = created_at
where updated_at is null;

alter table room_price_overrides
  alter column updated_at set default now();

alter table room_price_overrides
  alter column updated_at set not null;

create index if not exists idx_rpo_room on room_price_overrides (room_id);
create index if not exists idx_rpo_dates on room_price_overrides (start_date, end_date);
create index if not exists idx_rpo_room_updated
  on room_price_overrides (room_id, updated_at desc);
