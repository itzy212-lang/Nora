-- 30 Nov 2026. Automatic emails. A user switches each event on or off (and chooses send or save-as-draft); the log makes sure
-- the same email is never sent twice for the same change. Settings are the user's own (RLS); the log is server-only.
-- Rollback: drop table auto_email_settings; drop table auto_email_log;
create table if not exists public.auto_email_settings (
  user_id uuid not null,
  event text not null,
  enabled boolean not null default false,
  mode text not null default 'send' check (mode in ('send','draft')),
  updated_at timestamptz not null default now(),
  primary key (user_id, event)
);
alter table public.auto_email_settings enable row level security;
drop policy if exists auto_email_settings_select_own on public.auto_email_settings;
create policy auto_email_settings_select_own on public.auto_email_settings for select to authenticated using (auth.uid() = user_id);
drop policy if exists auto_email_settings_insert_own on public.auto_email_settings;
create policy auto_email_settings_insert_own on public.auto_email_settings for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists auto_email_settings_update_own on public.auto_email_settings;
create policy auto_email_settings_update_own on public.auto_email_settings for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.auto_email_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null,
  event text not null,
  dedupe_key text not null,
  recipients text,
  result text not null,
  unique (user_id, event, dedupe_key)
);
alter table public.auto_email_log enable row level security;
