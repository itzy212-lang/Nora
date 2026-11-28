-- 28 Nov 2026. A user taps "Add to wallet" on the dashboard. No payment provider yet, so this just records the ask;
-- it shows on the Admin page and clears when credit is added for that user. Server-only (RLS on, no policies).
-- Rollback: drop table public.wallet_topup_requests;
create table if not exists public.wallet_topup_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null,
  amount_pence integer not null check (amount_pence > 0),
  handled_at timestamptz
);
alter table public.wallet_topup_requests enable row level security;
create index if not exists wallet_topup_requests_open_idx on public.wallet_topup_requests (user_id) where handled_at is null;
