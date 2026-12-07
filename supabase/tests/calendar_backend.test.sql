-- KAEL calendar backend security and scheduling tests.
-- Runs only against the disposable local database created by CI.
begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(31);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
values
  (
    '40000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'calendar-a@example.test', '',
    clock_timestamp(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('kael_legal_acknowledgement',
      jsonb_build_object('accepted', true, 'action', 'draft_acknowledgement',
        'terms_version', '0.2-draft-2026-12-06',
        'privacy_version', '0.2-draft-2026-12-06')),
    clock_timestamp(), clock_timestamp(), false, false
  ),
  (
    '40000000-0000-4000-8000-000000000002',
    'authenticated', 'authenticated', 'calendar-b@example.test', '',
    clock_timestamp(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('kael_legal_acknowledgement',
      jsonb_build_object('accepted', true, 'action', 'draft_acknowledgement',
        'terms_version', '0.2-draft-2026-12-06',
        'privacy_version', '0.2-draft-2026-12-06')),
    clock_timestamp(), clock_timestamp(), false, false
  );

insert into private.account_plan_entitlements (
  account_id, plan_key, subscription_status, period_starts_at, period_ends_at
)
values
  ('40000000-0000-4000-8000-000000000001',
   'enterprise', 'active', clock_timestamp(), clock_timestamp() + interval '30 days'),
  ('40000000-0000-4000-8000-000000000002',
   'enterprise', 'active', clock_timestamp(), clock_timestamp() + interval '30 days');

insert into public.organizations (id, name, slug, created_by)
values
  ('50000000-0000-4000-8000-000000000001',
   'Calendar Tenant A', 'calendar-tenant-a', '40000000-0000-4000-8000-000000000001'),
  ('50000000-0000-4000-8000-000000000002',
   'Calendar Tenant B', 'calendar-tenant-b', '40000000-0000-4000-8000-000000000002');

insert into public.organization_memberships (
  organization_id, user_id, member_role, status, invited_by, accepted_at
)
values
  ('50000000-0000-4000-8000-000000000001',
   '40000000-0000-4000-8000-000000000001',
   'owner', 'active', '40000000-0000-4000-8000-000000000001', clock_timestamp()),
  ('50000000-0000-4000-8000-000000000002',
   '40000000-0000-4000-8000-000000000002',
   'owner', 'active', '40000000-0000-4000-8000-000000000002', clock_timestamp());

-- Privilege and RLS configuration.
select extensions.is(
  (select relrowsecurity from pg_class where oid = 'public.calendar_events'::regclass),
  true, 'calendar_events has RLS enabled'
);
select extensions.is(
  (select relrowsecurity from pg_class where oid = 'public.calendar_reminders'::regclass),
  true, 'calendar_reminders has RLS enabled'
);
select extensions.is(
  (select relrowsecurity from pg_class where oid = 'public.calendar_notifications'::regclass),
  true, 'calendar_notifications has RLS enabled'
);
select extensions.is(
  has_table_privilege('anon', 'public.calendar_events', 'SELECT'),
  false, 'anon cannot read calendar events'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.calendar_events', 'SELECT'),
  true, 'authenticated can read calendar events through RLS'
);
select extensions.is(
  has_column_privilege('authenticated', 'public.calendar_events', 'title', 'INSERT'),
  true, 'authenticated can create events using only permitted columns subject to RLS'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.calendar_reminders', 'INSERT'),
  false, 'authenticated cannot insert reminders directly'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.calendar_notifications', 'INSERT'),
  false, 'authenticated cannot forge notifications'
);
select extensions.is(
  has_column_privilege('authenticated', 'public.calendar_notifications', 'read_at', 'UPDATE'),
  true, 'authenticated can update only its notification read state'
);
select extensions.is(
  has_table_privilege('service_role', 'public.calendar_events', 'SELECT'),
  false, 'service_role has no direct calendar table access'
);
select extensions.is(
  has_column_privilege('authenticated', 'public.calendar_events', 'title', 'UPDATE'),
  true, 'authenticated can update editable event fields'
);
select extensions.is(
  has_column_privilege('authenticated', 'public.calendar_events', 'created_by', 'UPDATE'),
  false, 'authenticated cannot change the event creator'
);
select extensions.is(
  has_column_privilege('authenticated', 'public.calendar_events', 'organization_id', 'UPDATE'),
  false, 'authenticated cannot move an event to another organization'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.create_calendar_reminder(uuid,timestamptz)', 'EXECUTE'),
  true, 'authenticated can create its own reminder through the guarded RPC'
);
select extensions.is(
  has_function_privilege('anon', 'public.create_calendar_reminder(uuid,timestamptz)', 'EXECUTE'),
  false, 'anon cannot create reminders'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.dispatch_due_calendar_reminders(integer)', 'EXECUTE'),
  false, 'authenticated cannot run the internal dispatcher'
);
select extensions.is(
  has_function_privilege('anon', 'public.dispatch_due_calendar_reminders(integer)', 'EXECUTE'),
  false, 'anon cannot run the internal dispatcher'
);
select extensions.is(
  exists (
    select 1 from cron.job
    where jobname = 'kael-calendar-reminder-dispatch'
      and schedule = '* * * * *'
  ),
  true, 'Supabase Cron schedules the reminder dispatcher every minute'
);

-- Create a tenant-A event using the authenticated owner session.
set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',
  true
);

insert into public.calendar_events (
  organization_id, title, event_type, starts_at, timezone
)
values (
  '50000000-0000-4000-8000-000000000001',
  'Entregar processo',
  'deadline',
  clock_timestamp() + interval '1 day',
  'America/Sao_Paulo'
);

select extensions.is(
  (select count(*)::integer from public.calendar_events),
  1, 'tenant A can see its own event'
);
select extensions.is(
  (select count(*)::integer from public.calendar_events
   where organization_id = '50000000-0000-4000-8000-000000000002'),
  0, 'tenant A cannot see tenant B events'
);
select extensions.lives_ok(
  $$select public.create_calendar_reminder(
      (select id from public.calendar_events
       where organization_id = '50000000-0000-4000-8000-000000000001'),
      clock_timestamp() + interval '1 minute'
    )$$,
  'tenant A can create a future reminder for its event'
);
select extensions.is(
  (select count(*)::integer from public.calendar_reminders),
  1, 'the reminder is visible only to its recipient'
);

-- Tenant B cannot read tenant A's reminder or event.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',
  true
);
select extensions.is(
  (select count(*)::integer from public.calendar_reminders),
  0, 'tenant B cannot read tenant A reminders'
);
select extensions.is(
  (select count(*)::integer from public.calendar_events
   where organization_id = '50000000-0000-4000-8000-000000000001'),
  0, 'tenant B cannot read tenant A events'
);

-- Simulate the reminder reaching its due time, then run the database worker.
reset role;
update public.calendar_reminders
set remind_at = clock_timestamp() - interval '1 second'
where organization_id = '50000000-0000-4000-8000-000000000001';

select extensions.is(
  public.dispatch_due_calendar_reminders(100),
  1, 'the dispatcher materializes one due reminder'
);
select extensions.is(
  (select count(*)::integer from public.calendar_notifications),
  1, 'the dispatcher creates one persistent notification'
);
select extensions.is(
  public.dispatch_due_calendar_reminders(100),
  0, 'a delivered reminder is not dispatched twice'
);
select extensions.is(
  (select count(*)::integer from public.calendar_notifications),
  1, 're-running the dispatcher does not duplicate notifications'
);

-- The intended recipient can read and mark its own notification.
set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',
  true
);
select extensions.is(
  (select count(*)::integer from public.calendar_notifications),
  1, 'recipient can read its own notification'
);

update public.calendar_notifications
set read_at = clock_timestamp()
where recipient_user_id = '40000000-0000-4000-8000-000000000001';

select extensions.is(
  (select read_at is not null from public.calendar_notifications
   where recipient_user_id = '40000000-0000-4000-8000-000000000001'),
  true, 'recipient can mark its own notification as read'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',
  true
);
select extensions.is(
  (select count(*)::integer from public.calendar_notifications),
  0, 'tenant B cannot read tenant A notifications'
);

select * from extensions.finish();
rollback;
