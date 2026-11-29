-- 29 Nov 2026. Nora staff area: staff are NOT users of any company. Own table, own sessions, own audit trail.
-- Sign in = staff email + 6-digit authenticator (TOTP) code. All three tables are server-only (RLS on, no policies).
-- Rollback: drop table staff_audit, staff_sessions, nora_staff;
create table if not exists public.nora_staff (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  email text not null unique,
  name text,
  active boolean not null default true,
  totp_secret text,
  totp_confirmed boolean not null default false,
  last_used_step bigint not null default 0,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  setup_token_hash text,
  setup_expires_at timestamptz
);
create table if not exists public.staff_sessions (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.nora_staff(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create table if not exists public.staff_audit (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  staff_id uuid references public.nora_staff(id) on delete set null,
  action text not null,
  target_user_id uuid,
  detail jsonb
);
alter table public.nora_staff enable row level security;
alter table public.staff_sessions enable row level security;
alter table public.staff_audit enable row level security;
create index if not exists staff_audit_target_idx on public.staff_audit (target_user_id, created_at desc);
