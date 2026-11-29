-- 29 Nov 2026. Nora subscription invoices (what Nora bills its customers; NOT the surveyors own client invoices in "invoices"), one row per invoice, so staff can see paid / not paid. Filled by the billing
-- integration (GoCardless) when it is added; empty until then. Usage statements are NOT stored here: they are worked out from
-- the wallet top-ups and posted letters (api/lib/billing-view.js). Server-only (RLS on, no policies).
-- Rollback: drop table nora_invoices;
create table if not exists public.nora_invoices (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null,
  kind text not null default 'subscription' check (kind in ('subscription','usage')),
  number text,
  period_start date,
  period_end date,
  net_pence integer not null default 0,
  vat_pence integer not null default 0,
  gross_pence integer not null default 0,
  status text not null default 'unpaid' check (status in ('unpaid','paid','void')),
  issued_at timestamptz not null default now(),
  paid_at timestamptz,
  external_ref text
);
alter table public.nora_invoices enable row level security;
create index if not exists nora_invoices_user_idx on public.nora_invoices (user_id, issued_at desc);
