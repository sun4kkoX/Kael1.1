-- Real two-connection regression test for membership authorization races.
-- Uses dblink only inside a disposable local Supabase database.
create extension if not exists dblink with schema extensions;
create extension if not exists pgtap with schema extensions;

drop trigger if exists kael_test_delay_tenant_invite on public.organization_memberships;
drop trigger if exists kael_test_log_tenant_removal on public.organization_memberships;
drop function if exists private.kael_test_delay_tenant_invite();
drop function if exists private.kael_test_log_tenant_removal();
drop function if exists private.kael_test_manager_invite();
drop function if exists private.kael_test_owner_remove();
drop table if exists private.kael_test_tenant_concurrency_events;

create table private.kael_test_tenant_concurrency_events (
  event_name text not null,
  recorded_at timestamptz not null default clock_timestamp()
);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
values
  (
    '90000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'tenant-concurrency-owner@example.test', '',
    clock_timestamp(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('kael_legal_acknowledgement',
      jsonb_build_object('accepted',true,'action','draft_acknowledgement',
        'terms_version','0.2-draft-2026-12-06',
        'privacy_version','0.2-draft-2026-12-06')),
    clock_timestamp(), clock_timestamp(), false, false
  ),
  (
    '90000000-0000-4000-8000-000000000002',
    'authenticated', 'authenticated', 'tenant-concurrency-manager@example.test', '',
    clock_timestamp(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('kael_legal_acknowledgement',
      jsonb_build_object('accepted',true,'action','draft_acknowledgement',
        'terms_version','0.2-draft-2026-12-06',
        'privacy_version','0.2-draft-2026-12-06')),
    clock_timestamp(), clock_timestamp(), false, false
  ),
  (
    '90000000-0000-4000-8000-000000000003',
    'authenticated', 'authenticated', 'tenant-concurrency-target@example.test', '',
    clock_timestamp(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('kael_legal_acknowledgement',
      jsonb_build_object('accepted',true,'action','draft_acknowledgement',
        'terms_version','0.2-draft-2026-12-06',
        'privacy_version','0.2-draft-2026-12-06')),
    clock_timestamp(), clock_timestamp(), false, false
  );

insert into public.organizations (id, name, slug, created_by)
values (
  '91000000-0000-4000-8000-000000000001',
  'Tenant concurrency test',
  'tenant-concurrency-test',
  '90000000-0000-4000-8000-000000000001'
);

insert into private.account_plan_entitlements (
  account_id, plan_key, subscription_status, period_starts_at, period_ends_at
)
values (
  '90000000-0000-4000-8000-000000000001',
  'enterprise',
  'active',
  clock_timestamp(),
  clock_timestamp() + interval '30 days'
);

insert into public.organization_memberships (
  organization_id, user_id, member_role, status, invited_by, accepted_at
)
values
  (
    '91000000-0000-4000-8000-000000000001',
    '90000000-0000-4000-8000-000000000001',
    'owner', 'active',
    '90000000-0000-4000-8000-000000000001', clock_timestamp()
  ),
  (
    '91000000-0000-4000-8000-000000000001',
    '90000000-0000-4000-8000-000000000002',
    'manager', 'active',
    '90000000-0000-4000-8000-000000000001', clock_timestamp()
  );

create or replace function private.kael_test_delay_tenant_invite()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.organization_id = '91000000-0000-4000-8000-000000000001'
     and new.user_id = '90000000-0000-4000-8000-000000000003'
     and new.status = 'invited' then
    perform pg_catalog.pg_sleep(1.5);
  end if;
  return new;
end;
$function$;

create trigger kael_test_delay_tenant_invite
before insert on public.organization_memberships
for each row execute function private.kael_test_delay_tenant_invite();

create or replace function private.kael_test_log_tenant_removal()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if old.organization_id = '91000000-0000-4000-8000-000000000001'
     and old.user_id = '90000000-0000-4000-8000-000000000002' then
    insert into private.kael_test_tenant_concurrency_events(event_name)
    values ('manager_removed');
  end if;
  return old;
end;
$function$;

create trigger kael_test_log_tenant_removal
after delete on public.organization_memberships
for each row execute function private.kael_test_log_tenant_removal();

create or replace function private.kael_test_manager_invite()
returns text
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform set_config(
    'request.jwt.claim.sub',
    '90000000-0000-4000-8000-000000000002',
    true
  );
  perform set_config(
    'request.jwt.claims',
    '{"sub":"90000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',
    true
  );
  perform public.invite_organization_member(
    '91000000-0000-4000-8000-000000000001',
    '90000000-0000-4000-8000-000000000003',
    'member'
  );
  insert into private.kael_test_tenant_concurrency_events(event_name)
  values ('invite_completed');
  return 'invited';
end;
$function$;

create or replace function private.kael_test_owner_remove()
returns text
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform set_config(
    'request.jwt.claim.sub',
    '90000000-0000-4000-8000-000000000001',
    true
  );
  perform set_config(
    'request.jwt.claims',
    '{"sub":"90000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',
    true
  );
  perform public.remove_organization_member(
    '91000000-0000-4000-8000-000000000001',
    '90000000-0000-4000-8000-000000000002'
  );
  return 'removed';
end;
$function$;

revoke all on function private.kael_test_delay_tenant_invite() from public, anon, authenticated, service_role;
revoke all on function private.kael_test_log_tenant_removal() from public, anon, authenticated, service_role;
revoke all on function private.kael_test_manager_invite() from public, anon, authenticated, service_role;
revoke all on function private.kael_test_owner_remove() from public, anon, authenticated, service_role;

begin;
select extensions.plan(7);

create temporary table tenant_concurrency_results (
  operation text primary key,
  result text not null
);

select extensions.is(
  extensions.dblink_connect(
    'tenant_manager_conn',
    format(
      'host=%s port=%s dbname=postgres user=postgres password=postgres',
      inet_server_addr(),
      inet_server_port()
    )
  ),
  'OK',
  'manager concurrency connection opens'
);
select extensions.is(
  extensions.dblink_connect(
    'tenant_owner_conn',
    format(
      'host=%s port=%s dbname=postgres user=postgres password=postgres',
      inet_server_addr(),
      inet_server_port()
    )
  ),
  'OK',
  'owner concurrency connection opens'
);

select extensions.is(
  extensions.dblink_send_query(
    'tenant_manager_conn',
    'select private.kael_test_manager_invite()'
  ),
  1,
  'manager invitation starts asynchronously'
);

-- The BEFORE INSERT trigger pauses the manager after its authorization row
-- lock is held. The owner now tries to remove that manager concurrently.
select pg_catalog.pg_sleep(0.2);
select extensions.is(
  extensions.dblink_send_query(
    'tenant_owner_conn',
    'select private.kael_test_owner_remove()'
  ),
  1,
  'owner removal starts asynchronously'
);

select extensions.is(
  extensions.dblink_is_busy('tenant_owner_conn'),
  1,
  'owner removal waits while the manager authorization lock is held'
);

insert into tenant_concurrency_results(operation, result)
select 'manager', result
from extensions.dblink_get_result('tenant_manager_conn') as query_result(result text);

insert into tenant_concurrency_results(operation, result)
select 'owner', result
from extensions.dblink_get_result('tenant_owner_conn') as query_result(result text);

select extensions.is(
  (select result from tenant_concurrency_results where operation = 'manager'),
  'invited',
  'manager invitation completes before the concurrent removal'
);
select extensions.ok(
  (
    select recorded_at from private.kael_test_tenant_concurrency_events
    where event_name = 'invite_completed'
  ) < (
    select recorded_at from private.kael_test_tenant_concurrency_events
    where event_name = 'manager_removed'
  ),
  'membership removal is serialized after the in-flight authorized invitation'
);

select extensions.dblink_disconnect('tenant_manager_conn');
select extensions.dblink_disconnect('tenant_owner_conn');

select * from extensions.finish();
commit;

-- Remove disposable concurrency fixtures and helper code.
drop trigger if exists kael_test_delay_tenant_invite on public.organization_memberships;
drop trigger if exists kael_test_log_tenant_removal on public.organization_memberships;
drop function if exists private.kael_test_delay_tenant_invite();
drop function if exists private.kael_test_log_tenant_removal();
drop function if exists private.kael_test_manager_invite();
drop function if exists private.kael_test_owner_remove();
delete from public.organizations
where id = '91000000-0000-4000-8000-000000000001';
delete from private.account_plan_entitlements
where account_id = '90000000-0000-4000-8000-000000000001';
delete from auth.users
where id in (
  '90000000-0000-4000-8000-000000000001',
  '90000000-0000-4000-8000-000000000002',
  '90000000-0000-4000-8000-000000000003'
);
drop table private.kael_test_tenant_concurrency_events;
