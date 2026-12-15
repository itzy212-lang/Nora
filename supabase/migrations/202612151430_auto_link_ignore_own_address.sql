-- 15 Dec 2026: automatic project linking must not treat the user's OWN address as a project contact.
-- The surveyor's own email is saved on owner records (the agreed surveyor), so any email sent from it matched that
-- project and was linked there; later emails with the same subject then inherited the wrong link.
-- Changes (plain code, no AI, same order of rules):
--  1. The "sender's address is on a project" rules (project contacts and adjoining owners) are skipped when the
--     email is one the user sent, or the sender is the user's own address (firm email or Nora login). Works for any
--     user and any mail provider; no address is written into the rule.
--  2. The "same subject as an already linked email" rule ignores delivery-failure, auto-reply and out-of-office subjects,
--     which are generic and say nothing about a project.
-- Existing links are NOT changed by this migration.
create or replace function public.auto_link_incoming_email_on_insert()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare
  v_project_id text;
  v_subject text;
  v_own boolean := false;
begin
  if new.project_id is not null then
    return new;
  end if;
  if new.is_other then
    return new;
  end if;

  v_subject := lower(trim(regexp_replace(coalesce(new.subject,''), '^(re|fw|fwd):\s*', '', 'i')));

  -- Is this the user's own mail? (sent by them, or from their own address)
  if new.direction = 'outgoing' or coalesce(new.is_sent, false) then
    v_own := true;
  elsif coalesce(new.sender_email,'') <> '' then
    v_own := exists (select 1 from public.firm_settings f where f.user_id::text = new.user_id::text and lower(coalesce(f.email,'')) = lower(new.sender_email))
          or exists (select 1 from auth.users u where u.id::text = new.user_id::text and lower(coalesce(u.email,'')) = lower(new.sender_email));
  end if;

  if new.thread_id is not null then
    select e.project_id into v_project_id
    from public.emails e
    where e.thread_id = new.thread_id
      and e.project_id is not null
    order by coalesce(e.sent_at,e.received_at,e.created_at) desc
    limit 1;
  end if;

  if v_project_id is null and v_subject <> ''
     and v_subject !~* '^(delivery status notification|undeliverable|mail delivery (failed|subsystem)|returned mail|automatic reply|auto(matic)?[- ]?reply|out of office)' then
    select min(e.project_id) into v_project_id
    from public.emails e
    where e.project_id is not null
      and lower(trim(regexp_replace(coalesce(e.subject,''), '^(re|fw|fwd):\s*', '', 'i'))) = v_subject
    having count(distinct e.project_id) = 1;
  end if;

  if v_project_id is null then
    select p.id into v_project_id
    from public.projects p
    where p.status <> 'closed'
      and coalesce(p.ref,'') <> ''
      and public.contains_whole_phrase(coalesce(new.subject,'') || ' ' || coalesce(new.body_preview,''), p.ref)
    limit 1;
  end if;

  if v_project_id is null then
    select p.id into v_project_id
    from public.projects p
    where p.status <> 'closed'
      and (
        public.contains_whole_phrase(coalesce(new.subject,'') || ' ' || coalesce(new.body_preview,''), p.bo_premise_address)
        or
        public.contains_whole_phrase(coalesce(new.subject,'') || ' ' || coalesce(new.body_preview,''), p.ao_premise_address)
      )
    limit 1;
  end if;

  if v_project_id is null and not v_own and coalesce(new.sender_email,'') <> '' then
    select p.id into v_project_id
    from public.projects p
    where p.status <> 'closed'
      and (
        coalesce(p.bo_1_email,'') ilike new.sender_email
        or coalesce(p.bo_2_email,'') ilike new.sender_email
        or coalesce(p.ao_email,'') ilike new.sender_email
        or coalesce(p.bos_email,'') ilike new.sender_email
        or exists (
          select 1 from jsonb_array_elements(
            case when p.aos is not null and jsonb_typeof(p.aos::jsonb)='array' then p.aos::jsonb else '[]'::jsonb end
          ) ao
          where coalesce(ao->>'email','') ilike new.sender_email
             or coalesce(ao->>'email2','') ilike new.sender_email
             or coalesce(ao->>'surv_email','') ilike new.sender_email
             or coalesce(ao->>'surveyorEmail','') ilike new.sender_email
        )
      )
    limit 1;
  end if;

  if v_project_id is null and not v_own and coalesce(new.sender_email,'') <> '' then
    select ao.project_id into v_project_id
    from public.adjoining_owners ao
    join public.projects p on p.id = ao.project_id
    where p.status <> 'closed'
      and (
        coalesce(ao.email,'') ilike new.sender_email
        or coalesce(ao.surveyor_email,'') ilike new.sender_email
        or coalesce(ao.third_surveyor_email,'') ilike new.sender_email
      )
    limit 1;
  end if;

  if v_project_id is not null then
    update public.emails
    set project_id = v_project_id,
        link_status = 'auto_linked',
        link_reason = 'Automatically linked on email ingestion',
        link_confidence = 1.0,
        linked_by = 'auto_link_ingestion',
        linked_at = now()
    where id = new.id;
  end if;

  return new;
end;
$function$;

-- Follow-up (same day, also applied): emails.user_id holds the mailbox address, so an incoming email from the
-- mailbox's own address is also treated as the user's own mail.
do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.proname = 'auto_link_incoming_email_on_insert' and p.pronamespace = 'public'::regnamespace;
  if d like '%v_own := exists%' and d not like '%lower(coalesce(new.user_id::text%' then
    d := replace(d, 'v_own := exists', 'v_own := lower(new.sender_email) = lower(coalesce(new.user_id::text, '''')) or exists');
    execute d;
  end if;
end $$;
