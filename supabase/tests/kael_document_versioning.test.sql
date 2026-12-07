-- Tenant isolation, immutable history, idempotent saves, and atomic AI billing.
-- Run only against the disposable local Supabase database via supabase test db.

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
    '61000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'document-owner-a@example.test', '',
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
    '61000000-0000-4000-8000-000000000002',
    'authenticated', 'authenticated', 'document-owner-b@example.test', '',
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
values
  (
    '62000000-0000-4000-8000-000000000001',
    'Document tenant A', 'document-tenant-a',
    '61000000-0000-4000-8000-000000000001'
  ),
  (
    '62000000-0000-4000-8000-000000000002',
    'Document tenant B', 'document-tenant-b',
    '61000000-0000-4000-8000-000000000002'
  );

insert into public.organization_memberships (
  organization_id, user_id, member_role, status, invited_by, accepted_at
)
values
  (
    '62000000-0000-4000-8000-000000000001',
    '61000000-0000-4000-8000-000000000001',
    'owner', 'active',
    '61000000-0000-4000-8000-000000000001', clock_timestamp()
  ),
  (
    '62000000-0000-4000-8000-000000000002',
    '61000000-0000-4000-8000-000000000002',
    'owner', 'active',
    '61000000-0000-4000-8000-000000000002', clock_timestamp()
  );

insert into private.account_plan_entitlements (
  account_id, plan_key, subscription_status, period_starts_at, period_ends_at
)
values (
  '61000000-0000-4000-8000-000000000001',
  'essential',
  'active',
  clock_timestamp() - interval '1 minute',
  clock_timestamp() + interval '29 days'
);

select extensions.ok(
  to_regclass('public.kael_documents_created_by_idx') is not null,
  'document creator foreign key has a supporting index'
);
select extensions.ok(
  to_regclass('public.kael_document_versions_created_by_idx') is not null,
  'version creator foreign key has a supporting index'
);

select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'public.kael_documents'::regclass),
  'document metadata has RLS enabled'
);
select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'public.kael_document_versions'::regclass),
  'document versions have RLS enabled'
);
select extensions.is(
  has_table_privilege('anon', 'public.kael_documents', 'SELECT'),
  false,
  'anonymous users cannot read documents'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.kael_documents', 'SELECT'),
  true,
  'authenticated users may read documents through tenant RLS'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.kael_documents', 'INSERT'),
  false,
  'authenticated users cannot create documents directly'
);
select extensions.is(
  has_table_privilege('service_role', 'public.kael_document_versions', 'INSERT'),
  false,
  'service role cannot bypass the save RPC with direct version inserts'
);
select extensions.is(
  has_function_privilege(
    'service_role',
    'public.save_kael_document_version(uuid,uuid,uuid,uuid,text,text,jsonb,uuid)',
    'EXECUTE'
  ),
  true,
  'trusted backend may execute the document save RPC'
);
select extensions.is(
  has_function_privilege(
    'authenticated',
    'public.save_kael_document_version(uuid,uuid,uuid,uuid,text,text,jsonb,uuid)',
    'EXECUTE'
  ),
  false,
  'browser users cannot call the privileged document save RPC'
);

create temporary table saved_first as
select *
from public.save_kael_document_version(
  '62000000-0000-4000-8000-000000000001',
  '61000000-0000-4000-8000-000000000001',
  null,
  '63000000-0000-4000-8000-000000000001',
  'Estoque',
  'spreadsheet',
  '{"schema_version":1,"sheets":[{"name":"Estoque","columns":["Produto"],"rows":[["Notebook"]]}]}'::jsonb,
  null
);

select extensions.is(
  (select version_number from saved_first),
  1,
  'first document save creates version one'
);
select extensions.is(
  (select is_idempotent from saved_first),
  false,
  'first document save is not marked as a replay'
);

create temporary table saved_first_retry as
select *
from public.save_kael_document_version(
  '62000000-0000-4000-8000-000000000001',
  '61000000-0000-4000-8000-000000000001',
  null,
  '63000000-0000-4000-8000-000000000001',
  'Estoque',
  'spreadsheet',
  '{"schema_version":1,"sheets":[{"name":"Estoque","columns":["Produto"],"rows":[["Notebook"]]}]}'::jsonb,
  null
);

select extensions.is(
  (select is_idempotent from saved_first_retry),
  true,
  'repeating the same save request returns the original version'
);
select extensions.is(
  (
    select count(*)::integer
    from public.kael_document_versions
    where document_id = (select document_id from saved_first)
  ),
  1,
  'idempotent save does not create a duplicate version'
);

select extensions.throws_ok(
  $$select * from public.save_kael_document_version(
    '62000000-0000-4000-8000-000000000001',
    '61000000-0000-4000-8000-000000000001',
    null,
    '63000000-0000-4000-8000-000000000001',
    'Estoque',
    'spreadsheet',
    '{"schema_version":1,"sheets":[{"name":"Estoque","columns":["Produto"],"rows":[["Mouse"]]}]}'::jsonb,
    null
  )$$,
  'P0001',
  'KAEL_DOCUMENT_IDEMPOTENCY_CONFLICT',
  'reusing a save request id with different content is rejected'
);

select extensions.throws_ok(
  format(
    'delete from public.kael_document_versions where id = %L',
    (select version_id from saved_first)
  ),
  '55000',
  'KAEL_DOCUMENT_VERSIONS_ARE_IMMUTABLE',
  'an existing document snapshot cannot be deleted'
);

create temporary table saved_second as
select *
from public.save_kael_document_version(
  '62000000-0000-4000-8000-000000000001',
  '61000000-0000-4000-8000-000000000001',
  (select document_id from saved_first),
  '63000000-0000-4000-8000-000000000002',
  'Estoque atualizado',
  'spreadsheet',
  '{"schema_version":1,"sheets":[{"name":"Estoque","columns":["Produto","Categoria"],"rows":[["Notebook","Informática"]]}]}'::jsonb,
  null
);

select extensions.is(
  (select version_number from saved_second),
  2,
  'subsequent save appends version two'
);

select extensions.throws_ok(
  $$select * from public.save_kael_document_version(
    '62000000-0000-4000-8000-000000000001',
    '61000000-0000-4000-8000-000000000002',
    (select document_id from saved_first),
    '63000000-0000-4000-8000-000000000003',
    'Tentativa cruzada',
    'spreadsheet',
    '{"schema_version":1,"sheets":[]}'::jsonb,
    null
  )$$,
  '42501',
  'KAEL_DOCUMENT_ORGANIZATION_ACCESS_DENIED',
  'a user from another tenant cannot save into this organization'
);

select extensions.throws_ok(
  format(
    'update public.kael_document_versions set title = %L where id = %L',
    'Alterado',
    (select version_id from saved_first)
  ),
  '55000',
  'KAEL_DOCUMENT_VERSIONS_ARE_IMMUTABLE',
  'existing document snapshots cannot be edited'
);

set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '61000000-0000-4000-8000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"61000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',
  true
);
select extensions.is(
  (
    select count(*)::integer
    from public.kael_documents
    where organization_id = '62000000-0000-4000-8000-000000000001'
  ),
  0,
  'tenant B cannot see tenant A document metadata'
);
select extensions.is(
  (
    select count(*)::integer
    from public.kael_document_versions
    where organization_id = '62000000-0000-4000-8000-000000000001'
  ),
  0,
  'tenant B cannot see tenant A document snapshots'
);
reset role;

create temporary table reserved_document_ai as
select *
from public.reserve_kael_ai_usage(
  '62000000-0000-4000-8000-000000000001',
  '61000000-0000-4000-8000-000000000001',
  '64000000-0000-4000-8000-000000000001',
  'spreadsheet_plan',
  repeat('a', 64)
);

select extensions.is(
  (select usage_status from reserved_document_ai),
  'reserved',
  'AI operation remains reserved before document version is saved'
);

select extensions.is(
  public.start_kael_ai_usage_attempt(
    (select event_id from reserved_document_ai),
    '61000000-0000-4000-8000-000000000001',
    'google_gemini',
    'test-model'
  )::integer,
  1,
  'AI provider attempt starts for the reserved operation'
);

select extensions.is(
  public.finish_kael_ai_usage_attempt(
    (select event_id from reserved_document_ai),
    '61000000-0000-4000-8000-000000000001',
    1::smallint,
    true,
    null,
    200
  ),
  'succeeded',
  'successful AI attempt is recorded before saving'
);

select extensions.is(
  (
    select status
    from private.kael_ai_usage_events
    where id = (select event_id from reserved_document_ai)
  ),
  'reserved',
  'successful planning alone does not commit the AI quota'
);

create temporary table saved_with_ai as
select *
from public.save_kael_document_version(
  '62000000-0000-4000-8000-000000000001',
  '61000000-0000-4000-8000-000000000001',
  (select document_id from saved_first),
  '63000000-0000-4000-8000-000000000004',
  'Estoque com IA',
  'spreadsheet',
  '{"schema_version":1,"sheets":[{"name":"Estoque","columns":["Produto"],"rows":[["Notebook"]]}]}'::jsonb,
  (select event_id from reserved_document_ai)
);

select extensions.is(
  (select ai_usage_status from saved_with_ai),
  'committed',
  'saving the generated version commits the AI usage in the same transaction'
);
select extensions.is(
  (
    select status
    from private.kael_ai_usage_events
    where id = (select event_id from reserved_document_ai)
  ),
  'committed',
  'AI usage ledger is committed only after successful version persistence'
);

create temporary table saved_with_ai_retry as
select *
from public.save_kael_document_version(
  '62000000-0000-4000-8000-000000000001',
  '61000000-0000-4000-8000-000000000001',
  (select document_id from saved_first),
  '63000000-0000-4000-8000-000000000004',
  'Estoque com IA',
  'spreadsheet',
  '{"schema_version":1,"sheets":[{"name":"Estoque","columns":["Produto"],"rows":[["Notebook"]]}]}'::jsonb,
  (select event_id from reserved_document_ai)
);

select extensions.is(
  (select is_idempotent from saved_with_ai_retry),
  true,
  'repeating an AI-backed save does not commit or charge a second time'
);
select extensions.is(
  (
    select count(*)::integer
    from public.kael_document_versions
    where ai_usage_event_id = (select event_id from reserved_document_ai)
  ),
  1,
  'an AI usage event can be attached to only one immutable version'
);

create temporary table clarification_usage as
select *
from public.reserve_kael_ai_usage(
  '62000000-0000-4000-8000-000000000001',
  '61000000-0000-4000-8000-000000000001',
  '64000000-0000-4000-8000-000000000002',
  'spreadsheet_plan',
  repeat('b', 64)
);

select extensions.is(
  public.refund_kael_ai_usage(
    (select event_id from clarification_usage),
    '61000000-0000-4000-8000-000000000001',
    'needs_clarification'
  ),
  'refunded',
  'an AI clarification can be marked non-billable'
);
select extensions.is(
  (
    select refund_reason
    from private.kael_ai_usage_events
    where id = (select event_id from clarification_usage)
  ),
  'needs_clarification',
  'the clarification refund reason is retained in the usage ledger'
);

select * from extensions.finish();
rollback;
