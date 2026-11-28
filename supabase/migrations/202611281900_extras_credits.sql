-- 28 Nov 2026. Prepaid credit for extras (posted letters first). A row here is credit added to a person's balance
-- (negative = taken away). What has been spent is not stored twice: it is read from posted_letters (price + VAT of
-- every real, non-test letter). Balance = credits - spent. Server-only: RLS on, no policies.
-- Rollback: drop table public.extras_credits;
create table if not exists public.extras_credits (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null,
  amount_pence integer not null check (amount_pence <> 0),
  note text,
  added_by uuid
);
alter table public.extras_credits enable row level security;
create index if not exists extras_credits_user_idx on public.extras_credits (user_id);
