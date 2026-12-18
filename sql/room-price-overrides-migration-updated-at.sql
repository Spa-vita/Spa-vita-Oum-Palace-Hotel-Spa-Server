-- Allow demand-based overlapping tariffs: track last edit for "latest wins" resolution.
-- Safe to re-run.

alter table public.room_price_overrides
  add column if not exists updated_at timestamptz;

-- Existing rows: treat creation time as last edit so history stays meaningful.
update public.room_price_overrides
set updated_at = created_at
where updated_at is null;

alter table public.room_price_overrides
  alter column updated_at set default now();

alter table public.room_price_overrides
  alter column updated_at set not null;

create index if not exists idx_rpo_room_updated
  on public.room_price_overrides (room_id, updated_at desc);
