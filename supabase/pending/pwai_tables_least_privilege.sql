-- NOT APPLIED. Written 2 Dec 2026, waiting for the owner's go-ahead.
-- Least privilege for the separate partywall_ai app's tables.
-- Today: pwai_orders, pwai_surveyors and pwai_templates have row security OFF and the public (anon) key can read,
-- change and delete every row, including customer emails and adjoining-owner details. The public select policies on
-- pwai_orders and pwai_surveyor_referrals are "true" for everyone.
-- After: row security ON for all of them; the public key keeps only the narrow access a public form needs, limited by
-- column. Edge functions use the service role and are unaffected.
-- ROLLBACK (restores the old, open state): alter table ... disable row level security; grant all on ... to anon, authenticated;

-- pwai_orders
alter table public.pwai_orders enable row level security;
revoke all on public.pwai_orders from anon, authenticated;
drop policy if exists pwai_orders_anon_insert on public.pwai_orders;
drop policy if exists pwai_orders_anon_select_by_ref on public.pwai_orders;
drop policy if exists pwai_orders_anon_update_surveyor on public.pwai_orders;
create policy pwai_orders_anon_insert on public.pwai_orders for insert to anon
  with check (origin_app = 'partywall_ai' and coalesce(payment_status,'pending') = 'pending');
create policy pwai_orders_anon_select_status on public.pwai_orders for select to anon using (true);
create policy pwai_orders_anon_update_surveyor on public.pwai_orders for update to anon
  using (origin_app = 'partywall_ai') with check (origin_app = 'partywall_ai');
grant insert on public.pwai_orders to anon;
-- status lookup by reference only: customer email, wizard answers and adjoining-owner details are NOT readable
grant select (order_ref, payment_status, processing_status, created_at, updated_at, surveyor_selected) on public.pwai_orders to anon;
grant update (surveyor_selected, own_surveyor_name, own_surveyor_firm, surveyor_selection) on public.pwai_orders to anon;

-- pwai_surveyors (surveyor panel: personal details of other surveyors)
alter table public.pwai_surveyors enable row level security;
revoke all on public.pwai_surveyors from anon, authenticated;
drop policy if exists pwai_surveyors_anon_select_active on public.pwai_surveyors;
drop policy if exists pwai_surveyors_anon_apply on public.pwai_surveyors;
create policy pwai_surveyors_anon_select_active on public.pwai_surveyors for select to anon using (status = 'active');
create policy pwai_surveyors_anon_apply on public.pwai_surveyors for insert to anon with check (status = 'pending');
grant select (id, name, firm, qualifications, postcode_areas, status) on public.pwai_surveyors to anon;
grant insert (name, firm, email, phone, qualifications, postcode_areas) on public.pwai_surveyors to anon;

-- pwai_templates (document templates: nobody but the service role may change them)
alter table public.pwai_templates enable row level security;
revoke all on public.pwai_templates from anon, authenticated;
drop policy if exists pwai_templates_anon_select_active on public.pwai_templates;
create policy pwai_templates_anon_select_active on public.pwai_templates for select to anon using (is_active);
grant select (template_key, display_name, file_name, version, is_active) on public.pwai_templates to anon;

-- pwai_surveyor_referrals
alter table public.pwai_surveyor_referrals enable row level security;
revoke all on public.pwai_surveyor_referrals from anon, authenticated;
drop policy if exists "anon insert referrals" on public.pwai_surveyor_referrals;
drop policy if exists "service read referrals" on public.pwai_surveyor_referrals;
create policy pwai_referrals_anon_insert on public.pwai_surveyor_referrals for insert to anon with check (coalesce(invoiced,false) = false);
grant insert (order_id, surveyor_id, order_ref, ao_label, notice_type) on public.pwai_surveyor_referrals to anon;

-- the other pwai tables already have row security with service-role-only policies: remove the unused default grants
revoke all on public.pwai_email_logs, public.pwai_generated_documents, public.pwai_land_registry_lookups,
  public.pwai_order_items, public.pwai_payments, public.pwai_processing_events from anon, authenticated;
