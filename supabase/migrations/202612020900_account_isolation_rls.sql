-- 2 Dec 2026: account isolation. Every table the browser or an API reads must only show a signed-in user their own rows.
-- ROLLBACK for any table: alter table public.<t> disable row level security;  (policies can stay)

create or replace function public.nora_is_me(uid text) returns boolean
language sql stable as $$ select uid is not null and (uid = auth.uid()::text or uid = (auth.jwt() ->> 'email')) $$;

create or replace function public.nora_owns_project(pid text) returns boolean
language sql stable security definer set search_path = public as $$
  select pid is not null and exists (select 1 from public.projects p where p.id::text = pid and (p.user_id = auth.uid() or p.user_id::text = (auth.jwt() ->> 'email')))
$$;

create or replace function public.nora_owns_session(sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select sid is not null and exists (select 1 from public.ai_sessions s where s.id = sid and (s.user_id = auth.uid()::text or s.user_id = (auth.jwt() ->> 'email')))
$$;

create or replace function public.nora_owns_email(eid text) returns boolean
language sql stable security definer set search_path = public as $$
  select eid is not null and exists (select 1 from public.emails e where (e.id::text = eid or e.external_id = eid) and (e.user_id = auth.uid()::text or e.user_id = (auth.jwt() ->> 'email')))
$$;

create or replace function public.nora_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_plans u where u.user_id = auth.uid() and coalesce(u.is_admin,false))
$$;

revoke all on function public.nora_is_me(text), public.nora_owns_project(text), public.nora_owns_session(uuid), public.nora_owns_email(text), public.nora_is_admin() from public, anon;
grant execute on function public.nora_is_me(text), public.nora_owns_project(text), public.nora_owns_session(uuid), public.nora_owns_email(text), public.nora_is_admin() to authenticated, service_role;

-- 1. Drop the allow-everything policies
drop policy if exists "Full access ai_context_items" on public.ai_context_items;
drop policy if exists "Full access ai_draft_versions" on public.ai_draft_versions;
drop policy if exists "Full access ai_drafts" on public.ai_drafts;
drop policy if exists "Service role full access - ai_extracted_facts" on public.ai_extracted_facts;
drop policy if exists "Full access ai_instruction_sets" on public.ai_instruction_sets;
drop policy if exists "Service role full access - ai_messages" on public.ai_messages;
drop policy if exists "Full access ai_session_uploads" on public.ai_session_uploads;
drop policy if exists "Service role full access - ai_sessions" on public.ai_sessions;
drop policy if exists "Service role full access - ai_working_context" on public.ai_working_context;
drop policy if exists "Full access chat_uploads" on public.chat_uploads;
drop policy if exists "users_own_clause_library" on public.clause_library;
drop policy if exists "Allow all authenticated" on public.email_auto_drafts;
drop policy if exists "Allow anon select" on public.email_auto_drafts;
drop policy if exists "Full access email_lead_map" on public.email_lead_map;
drop policy if exists "Full access email_project_links" on public.email_project_links;
drop policy if exists "Full access lead_events" on public.lead_events;
drop policy if exists "Full access project_events" on public.project_events;
drop policy if exists "Service role full access" on public.push_subscriptions;
drop policy if exists "user_integrations_insert" on public.user_integrations;
drop policy if exists "Service role can insert attachments" on public.email_attachments;
drop policy if exists "users can read their own attachments" on public.email_attachments;

-- 2. Own-row tables (user_id text)
do $$ declare t text; begin
  foreach t in array array['ely_data','email_project_links','clause_library','push_subscriptions','chat_uploads'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists nora_own on public.%I', t);
    execute format('create policy nora_own on public.%I for all to authenticated using (public.nora_is_me(user_id)) with check (public.nora_is_me(user_id))', t);
  end loop;
end $$;

-- 3. Project-scoped tables (project_id text)
do $$ declare t text; begin
  foreach t in array array['scope_items','project_rooms','programme_tasks','portal_visibility','payment_stages','quotes','project_materials','project_memory','project_tasks','minutes_sessions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists nora_own on public.%I', t);
    execute format('create policy nora_own on public.%I for all to authenticated using (public.nora_owns_project(project_id)) with check (public.nora_owns_project(project_id))', t);
  end loop;
end $$;

create policy nora_own on public.scope_item_rooms for all to authenticated
  using (exists (select 1 from public.scope_items s where s.id = scope_item_rooms.scope_item_id and public.nora_owns_project(s.project_id)))
  with check (exists (select 1 from public.scope_items s where s.id = scope_item_rooms.scope_item_id and public.nora_owns_project(s.project_id)));
alter table public.scope_item_rooms enable row level security;

-- 4. AI tables
create policy nora_own on public.ai_sessions for all to authenticated using (public.nora_is_me(user_id)) with check (public.nora_is_me(user_id));
create policy nora_own on public.ai_messages for all to authenticated using (public.nora_is_me(user_id) or public.nora_owns_session(session_id)) with check (public.nora_is_me(user_id) or public.nora_owns_session(session_id));
create policy nora_own on public.ai_session_uploads for all to authenticated using (public.nora_is_me(user_id) or public.nora_owns_session(session_id)) with check (public.nora_is_me(user_id) or public.nora_owns_session(session_id));
create policy nora_own on public.ai_context_items for all to authenticated using (public.nora_owns_session(session_id)) with check (public.nora_owns_session(session_id));
create policy nora_own on public.ai_drafts for all to authenticated using (public.nora_owns_session(session_id) or public.nora_owns_project(project_id)) with check (public.nora_owns_session(session_id) or public.nora_owns_project(project_id));
create policy nora_own on public.ai_draft_versions for all to authenticated
  using (exists (select 1 from public.ai_drafts d where d.id = ai_draft_versions.draft_id and (public.nora_owns_session(d.session_id) or public.nora_owns_project(d.project_id))))
  with check (exists (select 1 from public.ai_drafts d where d.id = ai_draft_versions.draft_id and (public.nora_owns_session(d.session_id) or public.nora_owns_project(d.project_id))));
create policy nora_own on public.ai_extracted_facts for all to authenticated using (public.nora_owns_session(session_id) or public.nora_owns_project(project_id)) with check (public.nora_owns_session(session_id) or public.nora_owns_project(project_id));
create policy nora_own on public.ai_working_context for all to authenticated using (public.nora_owns_session(session_id) or public.nora_owns_project(project_id)) with check (public.nora_owns_session(session_id) or public.nora_owns_project(project_id));
create policy nora_own on public.project_events for all to authenticated using (public.nora_is_me(user_id) or public.nora_owns_project(project_id)) with check (public.nora_is_me(user_id) or public.nora_owns_project(project_id));

-- 5. Email-related
create policy nora_own on public.email_auto_drafts for all to authenticated using (public.nora_owns_project(project_id) or public.nora_owns_email(email_id)) with check (public.nora_owns_project(project_id) or public.nora_owns_email(email_id));
create policy nora_own on public.email_lead_map for all to authenticated using (public.nora_owns_email(email_id)) with check (public.nora_owns_email(email_id));
create policy nora_own on public.lead_events for all to authenticated
  using (exists (select 1 from public.leads l where l.id = lead_events.lead_id and public.nora_is_me(l.user_id)))
  with check (exists (select 1 from public.leads l where l.id = lead_events.lead_id and public.nora_is_me(l.user_id)));
alter table public.email_attachments enable row level security;
create policy nora_read_own on public.email_attachments for select to authenticated
  using (exists (select 1 from public.emails e where (e.id = email_attachments.email_id or e.external_id = email_attachments.email_external_id) and public.nora_is_me(e.user_id)));

-- 6. OAuth tokens: only your own row
alter table public.user_integrations enable row level security;
create policy user_integrations_insert on public.user_integrations for insert to authenticated with check (auth.uid() = user_id);

-- 7. Debug tables
alter table public.oauth_debug enable row level security;
create policy nora_insert_only on public.oauth_debug for insert to authenticated with check (true);
alter table public.debug_payloads enable row level security;
create policy nora_admin_read on public.debug_payloads for select to authenticated using (public.nora_is_admin());

-- 8. Server-only tables: row security on, no policy = no access except the service key
alter table public.employees enable row level security;
alter table public.employee_project_links enable row level security;
alter table public.employee_time_entries enable row level security;
alter table public.minutes_claims enable row level security;
alter table public.minutes_notes enable row level security;
alter table public.portal_users enable row level security;
alter table public.portal_approvals enable row level security;
alter table public.portal_approval_comments enable row level security;
alter table public.portal_delay_requests enable row level security;
