-- 29 Nov 2026. The day a customer's paid subscription starts: monthly invoices run from this date.
-- Also: unique invoice per customer/kind/period (so generating twice never double-bills) and invoice numbers NORA-000001...
-- Rollback: alter table user_plans drop column subscribed_at; drop index nora_invoices_period_uq; drop sequence nora_invoice_seq;
alter table public.user_plans add column if not exists subscribed_at timestamptz;
create sequence if not exists public.nora_invoice_seq;
alter table public.nora_invoices alter column number set default ('NORA-' || lpad(nextval('public.nora_invoice_seq')::text, 6, '0'));
create unique index if not exists nora_invoices_period_uq on public.nora_invoices (user_id, kind, period_start);
alter table public.nora_invoices add column if not exists emailed_at timestamptz;
