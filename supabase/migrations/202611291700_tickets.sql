-- 29 Nov 2026. Nora's own support tickets. A customer raises one from inside Nora; staff work them in the staff area.
-- Status: new (no staff reply yet) -> open (being worked) -> waiting (staff replied, waiting on customer) -> done.
-- Server-only: RLS on, no policies (api/tickets.js for customers, api/staff.js for staff).
-- Rollback: drop table ticket_messages, tickets;
create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  user_id uuid not null,
  subject text not null,
  status text not null default 'new' check (status in ('new','open','waiting','done')),
  page text,
  plan_label text,
  last_message_at timestamptz not null default now(),
  last_from text not null default 'customer' check (last_from in ('customer','staff')),
  closed_at timestamptz
);
create table if not exists public.ticket_messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  author text not null check (author in ('customer','staff','note')),
  staff_id uuid,
  body text not null
);
alter table public.tickets enable row level security;
alter table public.ticket_messages enable row level security;
create index if not exists tickets_status_idx on public.tickets (status, last_message_at desc);
create index if not exists tickets_user_idx on public.tickets (user_id, last_message_at desc);
create index if not exists ticket_messages_ticket_idx on public.ticket_messages (ticket_id, created_at);
