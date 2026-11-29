-- 29 Nov 2026. Staff may only look inside a customer's account with the customer's consent. Staff ask; the customer sees a
-- 6-digit code inside their own Nora and tells it to staff; entering it opens ONE time-limited window. The customer can end
-- it early; once ended or expired, a new request and code is needed. Server-only (RLS on, no policies).
-- Rollback: drop table staff_access_requests;
create table if not exists public.staff_access_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  staff_id uuid not null references public.nora_staff(id) on delete cascade,
  user_id uuid not null,
  code text not null,
  code_expires_at timestamptz not null,
  attempts integer not null default 0,
  status text not null default 'pending' check (status in ('pending','granted','ended','expired','declined')),
  granted_at timestamptz,
  access_expires_at timestamptz,
  ended_at timestamptz
);
alter table public.staff_access_requests enable row level security;
create index if not exists staff_access_user_idx on public.staff_access_requests (user_id, created_at desc);
