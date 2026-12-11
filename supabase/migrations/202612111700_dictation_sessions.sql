-- Live dictation usage (api/dictation.js). Only the LENGTH of each dictation is kept, never the words.
-- Live dictation works without this table; it is only needed to count usage, and for the optional caps
-- (DICTATION_MONTHLY_MINUTES_PER_USER, DICTATION_MONTHLY_MINUTES_GLOBAL, DICTATION_STARTS_PER_MINUTE), which are off unless set.
create table if not exists public.dictation_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  zone text not null default 'eu',
  started_at timestamptz not null default now(),
  seconds integer check (seconds is null or (seconds >= 0 and seconds <= 1800))
);
create index if not exists dictation_sessions_user_started_idx on public.dictation_sessions (user_id, started_at desc);
alter table public.dictation_sessions enable row level security;
-- Written and read by Nora's server (service role). A signed-in user may read their own rows.
drop policy if exists dictation_sessions_own_read on public.dictation_sessions;
create policy dictation_sessions_own_read on public.dictation_sessions for select to authenticated using (user_id = (select auth.uid()));
