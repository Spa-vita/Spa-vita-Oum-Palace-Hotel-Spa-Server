-- Per-date "rooms en vente" capacity override (channel-manager calendar).
-- room_id = catalog rooms.id (same as room_units.type / price overrides).
-- Run in psql / Supabase SQL Editor. Safe to re-run.

create table if not exists public.room_sale_capacity (
  room_id text not null,
  date date not null,
  capacity int not null check (capacity >= 0),
  updated_at timestamptz not null default now(),
  primary key (room_id, date)
);

create index if not exists idx_rsc_date
  on public.room_sale_capacity (date);

create index if not exists idx_rsc_room_date
  on public.room_sale_capacity (room_id, date);
