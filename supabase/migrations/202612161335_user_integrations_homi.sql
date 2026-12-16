-- A person can also choose Homi as their calendar (see 202612152330_calendar_homi_provider.sql).
alter table public.user_integrations drop constraint user_integrations_calendar_provider_check;
alter table public.user_integrations add constraint user_integrations_calendar_provider_check check (calendar_provider = any (array['outlook'::text, 'gmail'::text, 'homi'::text]));
