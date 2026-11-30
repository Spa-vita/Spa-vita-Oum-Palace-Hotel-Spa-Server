-- Seasonal (period) price overrides, keyed by catalog room id (rooms.id).
-- Run in psql / Supabase SQL Editor.

create table if not exists room_price_overrides (
  id uuid primary key default gen_random_uuid(),
  room_id text not null,
  start_date date not null,
  end_date date not null,            -- inclusive
  price_amount integer not null check (price_amount >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_rpo_room on room_price_overrides (room_id);
create index if not exists idx_rpo_dates on room_price_overrides (start_date, end_date);
