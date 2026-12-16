-- Homi (the family organiser) can be a person's calendar for Nora's calendar sync, next to Outlook and Google.
alter table public.calendar_sync_state drop constraint calendar_sync_state_provider_check;
alter table public.calendar_sync_state add constraint calendar_sync_state_provider_check check (provider = any (array['outlook'::text, 'gmail'::text, 'homi'::text]));
