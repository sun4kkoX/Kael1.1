-- Real two-connection race test for atomic AI quota reservations.
-- Runs only against the disposable local Supabase database.
create extension if not exists dblink with schema extensions;
create extension if not exists pgtap with schema extensions;

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
values (
  'a5000000-0000-4000-8000-000000000001',
  'authenticated', 'authenticated', 'ai-usage-race@example.test', '',
  clock_timestamp(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object(
      'kael_legal_acknowledgement',
      jsonb_build_object(
        'accepted', true,
        'action', 'draft_acknowledgement',
        'terms_version', '0.2-draft-2026-12-06',
        'privacy_version', '0.2-draft-2026-12-06'
      )
    )::jsonb, clock_timestamp(), clock_timestamp(), false, false
);

insert into public.organizations (id, name, slug, created_by)
values (
  'a5100000-0000-4000-8000-000000000001',
  'AI usage concurrency test',
  'ai-usage-concurrency-test',
  'a5000000-0000-4000-8000-000000000001'
);

insert into public.organization_memberships (
  organization_id, user_id, member_role, status, invited_by, accepted_at
)
values (
  'a5100000-0000-4000-8000-000000000001',
  'a5000000-0000-4000-8000-000000000001',
  'owner', 'active',
  'a5000000-0000-4000-8000-000000000001', clock_timestamp()
);

insert into private.account_plan_entitlements (
  account_id, plan_key, subscription_status, period_starts_at, period_ends_at
)
values (
  'a5000000-0000-4000-8000-000000000001',
  'essential',
  'active',
  clock_timestamp() - interval '1 minute',
  clock_timestamp() + interval '29 days'
);

-- Leave exactly one available operation before racing two independent calls.
do $seed$
declare
  v_i integer;
begin
  for v_i in 1..49 loop
    perform public.reserve_kael_ai_usage(
      'a5100000-0000-4000-8000-000000000001',
      'a5000000-0000-4000-8000-000000000001',
      ('a5200000-0000-4000-8000-' || lpad(v_i::text, 12, '0'))::uuid,
      'spreadsheet_plan',
      repeat('a', 64)
    );
  end loop;
end;
$seed$;

create table private.kael_test_ai_usage_race_events (
  request_id uuid primary key,
  started_at timestamptz not null default clock_timestamp()
);

create or replace function private.kael_test_delay_ai_usage_insert()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.request_id in (
    'a5300000-0000-4000-8000-000000000001'::uuid,
    'a5300000-0000-4000-8000-000000000002'::uuid
  ) then
    insert into private.kael_test_ai_usage_race_events(request_id)
    values (new.request_id)
    on conflict do nothing;
    perform pg_catalog.pg_sleep(1.5);
  end if;
  return new;
end;
$function$;

create trigger kael_test_delay_ai_usage_insert
before insert on private.kael_ai_usage_events
for each row execute function private.kael_test_delay_ai_usage_insert();

create or replace function private.kael_test_ai_concurrent_reserve(
  p_request_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.reserve_kael_ai_usage(
    'a5100000-0000-4000-8000-000000000001',
    'a5000000-0000-4000-8000-000000000001',
    p_request_id,
    'spreadsheet_plan',
    repeat('b', 64)
  );
  return 'reserved';
exception
  when others then
    if sqlerrm = 'KAEL_AI_QUOTA_REACHED' then
      return 'quota_reached';
    end if;
    raise;
end;
$function$;

revoke all on function private.kael_test_delay_ai_usage_insert()
  from public, anon, authenticated, service_role;
revoke all on function private.kael_test_ai_concurrent_reserve(uuid)
  from public, anon, authenticated, service_role;

begin;
select extensions.plan(8);

create temporary table ai_usage_race_results (
  connection_name text primary key,
  result text not null
);

select extensions.is(
  extensions.dblink_connect(
    'ai_usage_race_one',
    format(
      'host=%s port=%s dbname=postgres user=postgres password=postgres',
      inet_server_addr(),
      inet_server_port()
    )
  ),
  'OK',
  'first concurrent database connection opens'
);
select extensions.is(
  extensions.dblink_connect(
    'ai_usage_race_two',
    format(
      'host=%s port=%s dbname=postgres user=postgres password=postgres',
      inet_server_addr(),
      inet_server_port()
    )
  ),
  'OK',
  'second concurrent database connection opens'
);
select extensions.is(
  extensions.dblink_send_query(
    'ai_usage_race_one',
    $$select private.kael_test_ai_concurrent_reserve('a5300000-0000-4000-8000-000000000001'::uuid)$$
  ),
  1,
  'first reservation starts and holds the account entitlement lock'
);

select pg_catalog.pg_sleep(0.2);

select extensions.is(
  extensions.dblink_send_query(
    'ai_usage_race_two',
    $$select private.kael_test_ai_concurrent_reserve('a5300000-0000-4000-8000-000000000002'::uuid)$$
  ),
  1,
  'second reservation starts while the first still holds the account lock'
);

select extensions.is(
  extensions.dblink_is_busy('ai_usage_race_two'),
  1,
  'second reservation waits on the same account entitlement row'
);

insert into ai_usage_race_results(connection_name, result)
select 'first', result
from extensions.dblink_get_result('ai_usage_race_one') as result_row(result text);

insert into ai_usage_race_results(connection_name, result)
select 'second', result
from extensions.dblink_get_result('ai_usage_race_two') as result_row(result text);

select extensions.is(
  (select result from ai_usage_race_results where connection_name = 'first'),
  'reserved',
  'first concurrent request receives the final available quota slot'
);
select extensions.is(
  (select result from ai_usage_race_results where connection_name = 'second'),
  'quota_reached',
  'second concurrent request is rejected instead of oversubscribing the plan'
);
select extensions.is(
  (
    select count(*)::integer
    from private.kael_ai_usage_events
    where account_id = 'a5000000-0000-4000-8000-000000000001'
      and status in ('reserved', 'committed')
  ),
  50,
  'concurrent reservations never exceed the exact 50-operation limit'
);

select extensions.dblink_disconnect('ai_usage_race_one');
select extensions.dblink_disconnect('ai_usage_race_two');

select * from extensions.finish();
commit;

drop trigger if exists kael_test_delay_ai_usage_insert on private.kael_ai_usage_events;
drop function if exists private.kael_test_delay_ai_usage_insert();
drop function if exists private.kael_test_ai_concurrent_reserve(uuid);
drop table if exists private.kael_test_ai_usage_race_events;
delete from private.kael_ai_usage_events
where account_id = 'a5000000-0000-4000-8000-000000000001';
delete from public.organizations
where id = 'a5100000-0000-4000-8000-000000000001';
delete from private.account_plan_entitlements
where account_id = 'a5000000-0000-4000-8000-000000000001';
delete from auth.users
where id = 'a5000000-0000-4000-8000-000000000001';
