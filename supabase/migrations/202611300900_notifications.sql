-- 30 Nov 2026. In-app notifications (the bell): e.g. a Letter of Appointment signed, an adjoining owner's notice response.
-- Rows are written by the server; each user can only read and mark their own as read.
-- Rollback: drop table notifications;
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null,
  kind text not null,
  title text not null,
  body text,
  url text,
  read_at timestamptz
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications for select to authenticated using (auth.uid() = user_id);
drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
