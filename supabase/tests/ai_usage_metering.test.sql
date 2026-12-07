-- KAEL AI usage metering tests. Runs only on the disposable local CI database.
begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(44);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
values
  (
    'a2000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'ai-meter-owner@example.test', '',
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
  ),
  (
    'a2000000-0000-4000-8000-000000000002',
    'authenticated', 'authenticated', 'ai-meter-member@example.test', '',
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
  ),
  (
    'a2000000-0000-4000-8000-000000000003',
    'authenticated', 'authenticated', 'ai-meter-outsider@example.test', '',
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
  ),
  (
    'a2000000-0000-4000-8000-000000000004',
    'authenticated', 'authenticated', null, '',
    clock_timestamp(),
    '{"provider":"anonymous","providers":["anonymous"]}'::jsonb,
    jsonb_build_object(
      'kael_legal_acknowledgement',
      jsonb_build_object(
        'accepted', true,
        'action', 'draft_acknowledgement',
        'terms_version', '0.2-draft-2026-12-06',
        'privacy_version', '0.2-draft-2026-12-06'
      )
    )::jsonb, clock_timestamp(), clock_timestamp(), false, true
  );

insert into public.organizations (id, name, slug, created_by)
values (
  'a2100000-0000-4000-8000-000000000001',
  'AI metering test',
  'ai-metering-test',
  'a2000000-0000-4000-8000-000000000001'
);

insert into public.organization_memberships (
  organization_id, user_id, member_role, status, invited_by, accepted_at
)
values
  (
    'a2100000-0000-4000-8000-000000000001',
    'a2000000-0000-4000-8000-000000000001',
    'owner', 'active',
    'a2000000-0000-4000-8000-000000000001', clock_timestamp()
  ),
  (
    'a2100000-0000-4000-8000-000000000001',
    'a2000000-0000-4000-8000-000000000002',
    'member', 'active',
    'a2000000-0000-4000-8000-000000000001', clock_timestamp()
  ),
  (
    'a2100000-0000-4000-8000-000000000001',
    'a2000000-0000-4000-8000-000000000004',
    'member', 'active',
    'a2000000-0000-4000-8000-000000000001', clock_timestamp()
  );

insert into private.account_plan_entitlements (
  account_id, plan_key, subscription_status, period_starts_at, period_ends_at
)
values (
  'a2000000-0000-4000-8000-000000000001',
  'essential',
  'active',
  clock_timestamp() - interval '1 minute',
  clock_timestamp() + interval '29 days'
);

-- The ledger is not readable directly, including by service_role.
select extensions.is(
  has_table_privilege('authenticated', 'private.kael_ai_usage_events', 'SELECT'),
  false,
  'authenticated cannot read the private usage ledger directly'
);
select extensions.is(
  has_table_privilege('service_role', 'private.kael_ai_usage_events', 'SELECT'),
  false,
  'service_role cannot bypass the usage RPC boundary with direct table reads'
);
select extensions.is(
  has_table_privilege('authenticated', 'private.kael_ai_usage_attempts', 'SELECT'),
  false,
  'authenticated cannot read provider attempt audit rows directly'
);

-- Only the trusted server role may execute usage-management RPCs.
select extensions.is(
  has_function_privilege('service_role', 'public.reserve_kael_ai_usage(uuid,uuid,uuid,text,text)', 'EXECUTE'),
  true,
  'service_role can reserve an AI operation'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.reserve_kael_ai_usage(uuid,uuid,uuid,text,text)', 'EXECUTE'),
  false,
  'authenticated users cannot reserve or refund quota directly'
);
select extensions.is(
  has_function_privilege('anon', 'public.reserve_kael_ai_usage(uuid,uuid,uuid,text,text)', 'EXECUTE'),
  false,
  'anonymous role cannot reserve AI quota'
);
select extensions.is(
  has_function_privilege('service_role', 'public.refund_kael_ai_usage(uuid,uuid,text)', 'EXECUTE'),
  true,
  'trusted server can refund an AI reservation'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.refund_kael_ai_usage(uuid,uuid,text)', 'EXECUTE'),
  false,
  'authenticated users cannot refund their own quota'
);

select extensions.is(
  has_function_privilege('service_role', 'public.start_kael_ai_usage_attempt(uuid,uuid,text,text)', 'EXECUTE'),
  true,
  'trusted server can start an audited provider attempt'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.start_kael_ai_usage_attempt(uuid,uuid,text,text)', 'EXECUTE'),
  false,
  'authenticated users cannot forge provider attempt records'
);
select extensions.is(
  has_function_privilege('service_role', 'public.commit_kael_ai_usage(uuid,uuid)', 'EXECUTE'),
  true,
  'trusted server can commit successful usage'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.commit_kael_ai_usage(uuid,uuid)', 'EXECUTE'),
  false,
  'authenticated users cannot commit their own usage'
);

-- The orphan cleanup is installed as a recurring database job.
select extensions.ok(
  exists (
    select 1 from cron.job
    where jobname = 'kael-ai-reservation-cleanup'
      and schedule = '* * * * *'
  ),
  'Supabase Cron schedules orphan reservation cleanup every minute'
);

-- Capture the first reservation once so its returned fields are asserted
-- without accidentally issuing a second idempotent call.
create temporary table ai_first_reservation_result (
  event_id uuid,
  usage_status text,
  is_new boolean,
  used_operations integer,
  operation_limit integer,
  period_starts_at timestamptz,
  period_ends_at timestamptz
);
grant select, insert on ai_first_reservation_result to service_role;

set local role service_role;
insert into ai_first_reservation_result
select *
from public.reserve_kael_ai_usage(
  'a2100000-0000-4000-8000-000000000001',
  'a2000000-0000-4000-8000-000000000001',
  'a2200000-0000-4000-8000-000000000001',
  'spreadsheet_plan',
  repeat('a', 64)
);

select extensions.is(
  (select usage_status from ai_first_reservation_result),
  'reserved',
  'first request creates a reserved usage event'
);
select extensions.is(
  (select is_new from ai_first_reservation_result),
  true,
  'first reservation is marked new'
);
select extensions.is(
  (select used_operations from ai_first_reservation_result),
  1,
  'reserved operation immediately consumes one quota slot'
);
select extensions.is(
  (
    select is_new
    from public.reserve_kael_ai_usage(
      'a2100000-0000-4000-8000-000000000001',
      'a2000000-0000-4000-8000-000000000001',
      'a2200000-0000-4000-8000-000000000001',
      'spreadsheet_plan',
      repeat('a', 64)
    )
  ),
  false,
  'repeating the same request_id is idempotent and does not reserve twice'
);
reset role;

select extensions.is(
  (
    select count(*)::integer
    from private.kael_ai_usage_events
    where account_id = 'a2000000-0000-4000-8000-000000000001'
  ),
  1,
  'idempotent retry leaves exactly one usage event'
);
select extensions.throws_ok(
  $$select * from public.reserve_kael_ai_usage(
    'a2100000-0000-4000-8000-000000000001',
    'a2000000-0000-4000-8000-000000000001',
    'a2200000-0000-4000-8000-000000000001',
    'spreadsheet_plan',
    repeat('b', 64)
  )$$,
  'P0001',
  'KAEL_AI_IDEMPOTENCY_CONFLICT',
  'reusing request_id with a different request fingerprint is rejected'
);
select extensions.throws_ok(
  $$select * from public.reserve_kael_ai_usage(
    'a2100000-0000-4000-8000-000000000001',
    'a2000000-0000-4000-8000-000000000003',
    'a2200000-0000-4000-8000-000000000002',
    'spreadsheet_plan',
    repeat('c', 64)
  )$$,
  '42501',
  'KAEL_AI_ORGANIZATION_ACCESS_DENIED',
  'user without active tenant membership cannot reserve quota'
);
select extensions.throws_ok(
  'select * from public.reserve_kael_ai_usage(
    ''a2100000-0000-4000-8000-000000000001'',
    ''a2000000-0000-4000-8000-000000000004'',
    ''a2200000-0000-4000-8000-000000000003'',
    ''spreadsheet_plan'',
    repeat(''d'', 64)
  )',
  '42501',
  'KAEL_AI_USAGE_ACTOR_INVALID',
  'anonymous Auth user cannot reserve AI quota even with a membership row'
);

-- One logical reservation supports at most two audited provider attempts.
select extensions.is(
  public.start_kael_ai_usage_attempt(
    (
      select id from private.kael_ai_usage_events
      where request_id = 'a2200000-0000-4000-8000-000000000001'
    ),
    'a2000000-0000-4000-8000-000000000001',
    'google_gemini',
    'test-model'
  )::integer,
  1,
  'first provider attempt starts at attempt number one'
);
select extensions.is(
  public.finish_kael_ai_usage_attempt(
    (
      select id from private.kael_ai_usage_events
      where request_id = 'a2200000-0000-4000-8000-000000000001'
    ),
    'a2000000-0000-4000-8000-000000000001',
    1::smallint,
    false,
    'provider_error',
    503
  ),
  'failed',
  'provider failure is persisted with a reason and HTTP status'
);
select extensions.is(
  public.start_kael_ai_usage_attempt(
    (
      select id from private.kael_ai_usage_events
      where request_id = 'a2200000-0000-4000-8000-000000000001'
    ),
    'a2000000-0000-4000-8000-000000000001',
    'google_gemini',
    'test-model'
  )::integer,
  2,
  'one retry reuses the original reserved quota slot'
);
select extensions.is(
  public.finish_kael_ai_usage_attempt(
    (
      select id from private.kael_ai_usage_events
      where request_id = 'a2200000-0000-4000-8000-000000000001'
    ),
    'a2000000-0000-4000-8000-000000000001',
    2::smallint,
    true,
    null,
    200
  ),
  'succeeded',
  'successful provider attempt is persisted'
);
select extensions.throws_ok(
  $$select public.start_kael_ai_usage_attempt(
    (
      select id from private.kael_ai_usage_events
      where request_id = 'a2200000-0000-4000-8000-000000000001'
    ),
    'a2000000-0000-4000-8000-000000000001',
    'google_gemini',
    'test-model'
  )$$,
  'P0001',
  'KAEL_AI_ATTEMPT_LIMIT_REACHED',
  'provider attempt count cannot exceed two per reservation'
);
select extensions.is(
  public.commit_kael_ai_usage(
    (
      select id from private.kael_ai_usage_events
      where request_id = 'a2200000-0000-4000-8000-000000000001'
    ),
    'a2000000-0000-4000-8000-000000000001'
  ),
  'committed',
  'successful provider operation commits its reservation'
);
select extensions.is(
  public.commit_kael_ai_usage(
    (
      select id from private.kael_ai_usage_events
      where request_id = 'a2200000-0000-4000-8000-000000000001'
    ),
    'a2000000-0000-4000-8000-000000000001'
  ),
  'committed',
  'repeated commit is idempotent'
);
select extensions.throws_ok(
  $$select public.refund_kael_ai_usage(
    (
      select id from private.kael_ai_usage_events
      where request_id = 'a2200000-0000-4000-8000-000000000001'
    ),
    'a2000000-0000-4000-8000-000000000001',
    'provider_error'
  )$$,
  'P0001',
  'KAEL_AI_COMMITTED_USAGE_CANNOT_BE_REFUNDED',
  'committed operation cannot be refunded by the ordinary failure path'
);

-- A rejected output is audited and refunded; the same request_id stays
-- idempotent and is not charged again.
select extensions.is(
  (
    select is_new
    from public.reserve_kael_ai_usage(
      'a2100000-0000-4000-8000-000000000001',
      'a2000000-0000-4000-8000-000000000002',
      'a2200000-0000-4000-8000-000000000004',
      'spreadsheet_plan',
      repeat('e', 64)
    )
  ),
  true,
  'active organization member can reserve under the same billing account'
);
select extensions.is(
  public.refund_kael_ai_usage(
    (
      select id from private.kael_ai_usage_events
      where request_id = 'a2200000-0000-4000-8000-000000000004'
    ),
    'a2000000-0000-4000-8000-000000000002',
    'grounding_rejected'
  ),
  'refunded',
  'grounding rejection refunds the reserved operation'
);
select extensions.is(
  (
    select refund_reason
    from private.kael_ai_usage_events
    where request_id = 'a2200000-0000-4000-8000-000000000004'
  ),
  'grounding_rejected',
  'refund reason is retained for audit'
);
select extensions.is(
  public.refund_kael_ai_usage(
    (
      select id from private.kael_ai_usage_events
      where request_id = 'a2200000-0000-4000-8000-000000000004'
    ),
    'a2000000-0000-4000-8000-000000000002',
    'grounding_rejected'
  ),
  'refunded',
  'repeated refund is idempotent'
);
select extensions.is(
  (
    select is_new
    from public.reserve_kael_ai_usage(
      'a2100000-0000-4000-8000-000000000001',
      'a2000000-0000-4000-8000-000000000002',
      'a2200000-0000-4000-8000-000000000004',
      'spreadsheet_plan',
      repeat('e', 64)
    )
  ),
  false,
  'repeating a refunded request_id does not create or charge a second event'
);
select extensions.is(
  (
    select count(*)::integer
    from private.kael_ai_usage_events
    where account_id = 'a2000000-0000-4000-8000-000000000001'
      and status in ('reserved', 'committed')
  ),
  1,
  'refunded operation no longer consumes the quota'
);

-- Fill the rest of the Essencial cycle. This proves reserved attempts count
-- atomically before provider execution, while the refunded event does not.
select extensions.lives_ok(
  $fill$
  do $block$
  declare
    v_i integer;
  begin
    for v_i in 1..49 loop
      perform public.reserve_kael_ai_usage(
        'a2100000-0000-4000-8000-000000000001',
        'a2000000-0000-4000-8000-000000000001',
        ('a2300000-0000-4000-8000-' || lpad(v_i::text, 12, '0'))::uuid,
        'spreadsheet_plan',
        repeat('f', 64)
      );
    end loop;
  end;
  $block$;
  $fill$,
  '49 additional unique reservations fill the remaining monthly operations'
);
select extensions.is(
  (
    select count(*)::integer
    from private.kael_ai_usage_events
    where account_id = 'a2000000-0000-4000-8000-000000000001'
      and status in ('reserved', 'committed')
  ),
  50,
  'reserved plus committed events stop exactly at the Essencial quota'
);
select extensions.throws_ok(
  $$select * from public.reserve_kael_ai_usage(
    'a2100000-0000-4000-8000-000000000001',
    'a2000000-0000-4000-8000-000000000001',
    'a2400000-0000-4000-8000-000000000001',
    'spreadsheet_plan',
    repeat('1', 64)
  )$$,
  'P0001',
  'KAEL_AI_QUOTA_REACHED',
  'the next unique request is rejected while all 50 quota slots are reserved or committed'
);

-- Orphaned reservations are refunded in bounded batches. The freed slot can
-- then be reserved again by a genuinely new logical request.
select extensions.is(
  public.start_kael_ai_usage_attempt(
    (
      select id
      from private.kael_ai_usage_events
      where request_id = 'a2300000-0000-4000-8000-000000000001'
    ),
    'a2000000-0000-4000-8000-000000000001',
    'google_gemini',
    'test-model'
  )::integer,
  1,
  'orphan fixture starts a provider attempt before expiry'
);

update private.kael_ai_usage_events
set expires_at = clock_timestamp() - interval '1 minute'
where request_id = 'a2300000-0000-4000-8000-000000000001';

select extensions.is(
  private.refund_expired_kael_ai_reservations(500),
  1,
  'orphan cleanup refunds one expired reservation'
);
select extensions.is(
  (
    select refund_reason
    from private.kael_ai_usage_events
    where request_id = 'a2300000-0000-4000-8000-000000000001'
  ),
  'reservation_expired',
  'orphan cleanup records reservation_expired reason'
);
select extensions.is(
  (
    select status
    from private.kael_ai_usage_attempts
    where usage_event_id = (
      select id from private.kael_ai_usage_events
      where request_id = 'a2300000-0000-4000-8000-000000000001'
    )
      and attempt_number = 1
  ),
  'failed',
  'orphan cleanup closes an unfinished provider attempt'
);
select extensions.is(
  (
    select failure_reason
    from private.kael_ai_usage_attempts
    where usage_event_id = (
      select id from private.kael_ai_usage_events
      where request_id = 'a2300000-0000-4000-8000-000000000001'
    )
      and attempt_number = 1
  ),
  'reservation_expired',
  'orphan attempt keeps an explicit reservation_expired audit reason'
);
select extensions.is(
  (
    select is_new
    from public.reserve_kael_ai_usage(
      'a2100000-0000-4000-8000-000000000001',
      'a2000000-0000-4000-8000-000000000001',
      'a2400000-0000-4000-8000-000000000002',
      'spreadsheet_plan',
      repeat('2', 64)
    )
  ),
  true,
  'orphan refund releases one slot for a new request'
);

select * from extensions.finish();
rollback;
