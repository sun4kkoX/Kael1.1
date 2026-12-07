-- Tenant isolation and privilege tests for the KAEL document archive.
-- Run in the disposable local/preview database with: supabase test db

begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(27);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
values
  (
    '21000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'archive-user-a@example.test', '',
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
    ),
    clock_timestamp(), clock_timestamp(), false, false
  ),
  (
    '21000000-0000-4000-8000-000000000002',
    'authenticated', 'authenticated', 'archive-user-b@example.test', '',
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
    ),
    clock_timestamp(), clock_timestamp(), false, false
  );

insert into public.organizations (id, name, slug, created_by)
values
  (
    '31000000-0000-4000-8000-000000000001',
    'Archive Tenant A', 'archive-tenant-a-test',
    '21000000-0000-4000-8000-000000000001'
  ),
  (
    '31000000-0000-4000-8000-000000000002',
    'Archive Tenant B', 'archive-tenant-b-test',
    '21000000-0000-4000-8000-000000000002'
  );

insert into public.organization_memberships (
  organization_id, user_id, member_role, status, invited_by, accepted_at
)
values
  (
    '31000000-0000-4000-8000-000000000001',
    '21000000-0000-4000-8000-000000000001',
    'owner', 'active',
    '21000000-0000-4000-8000-000000000001',
    clock_timestamp()
  ),
  (
    '31000000-0000-4000-8000-000000000002',
    '21000000-0000-4000-8000-000000000002',
    'owner', 'active',
    '21000000-0000-4000-8000-000000000002',
    clock_timestamp()
  );

-- Storage metadata fixtures make the document insert policy verify that an
-- original object exists before its relational metadata is accepted.
insert into storage.objects (bucket_id, name, owner, owner_id, metadata)
values
  (
    'kael-documents',
    '31000000-0000-4000-8000-000000000001/21000000-0000-4000-8000-000000000001/41000000-0000-4000-8000-000000000001.csv',
    '21000000-0000-4000-8000-000000000001',
    '21000000-0000-4000-8000-000000000001',
    '{"mimetype":"text/csv","size":128}'::jsonb
  ),
  (
    'kael-documents',
    '31000000-0000-4000-8000-000000000002/21000000-0000-4000-8000-000000000002/41000000-0000-4000-8000-000000000002.xlsx',
    '21000000-0000-4000-8000-000000000002',
    '21000000-0000-4000-8000-000000000002',
    '{"mimetype":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","size":256}'::jsonb
  ),
  (
    'kael-documents',
    '31000000-0000-4000-8000-000000000001/21000000-0000-4000-8000-000000000001/41000000-0000-4000-8000-000000000003.csv',
    '21000000-0000-4000-8000-000000000001',
    '21000000-0000-4000-8000-000000000001',
    '{"mimetype":"text/csv","size":64}'::jsonb
  );

insert into public.kael_documents (
  id, organization_id, uploaded_by, original_filename, file_format,
  mime_type, size_bytes, sha256, storage_path
)
values
  (
    '41000000-0000-4000-8000-000000000001',
    '31000000-0000-4000-8000-000000000001',
    '21000000-0000-4000-8000-000000000001',
    'tenant-a.csv', 'csv', 'text/csv', 128,
    repeat('a', 64),
    '31000000-0000-4000-8000-000000000001/21000000-0000-4000-8000-000000000001/41000000-0000-4000-8000-000000000001.csv'
  ),
  (
    '41000000-0000-4000-8000-000000000002',
    '31000000-0000-4000-8000-000000000002',
    '21000000-0000-4000-8000-000000000002',
    'tenant-b.xlsx', 'xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    256, repeat('b', 64),
    '31000000-0000-4000-8000-000000000002/21000000-0000-4000-8000-000000000002/41000000-0000-4000-8000-000000000002.xlsx'
  );

insert into public.kael_document_analyses (
  document_id, organization_id, analyzed_by, engine_version, result
)
values
  (
    '41000000-0000-4000-8000-000000000001',
    '31000000-0000-4000-8000-000000000001',
    '21000000-0000-4000-8000-000000000001',
    'analysis-test-v1',
    '{"filename":"tenant-a.csv","sheets":[]}'::jsonb
  ),
  (
    '41000000-0000-4000-8000-000000000002',
    '31000000-0000-4000-8000-000000000002',
    '21000000-0000-4000-8000-000000000002',
    'analysis-test-v1',
    '{"filename":"tenant-b.xlsx","sheets":[]}'::jsonb
  );

select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'public.kael_documents'::regclass),
  'document metadata has RLS enabled'
);
select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'public.kael_document_analyses'::regclass),
  'analysis snapshots have RLS enabled'
);
select extensions.is(
  has_table_privilege('anon', 'public.kael_documents', 'SELECT'),
  false,
  'anon cannot read document metadata'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.kael_documents', 'SELECT'),
  true,
  'authenticated can read documents through RLS'
);
select extensions.is(
  has_table_privilege('anon', 'public.kael_document_analyses', 'SELECT'),
  false,
  'anon cannot read analysis snapshots'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.kael_document_analyses', 'SELECT'),
  true,
  'authenticated can read analysis snapshots through RLS'
);
select extensions.is(
  has_table_privilege('anon', 'public.kael_documents', 'INSERT'),
  false,
  'anon cannot upload document metadata'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.kael_documents', 'INSERT'),
  false,
  'authenticated cannot forge document metadata directly'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.kael_document_analyses', 'INSERT'),
  false,
  'authenticated cannot forge analysis snapshots directly'
);
select extensions.is(
  has_table_privilege('service_role', 'public.kael_documents', 'INSERT'),
  true,
  'trusted backend role can insert document metadata'
);
select extensions.is(
  has_table_privilege('service_role', 'public.kael_document_analyses', 'INSERT'),
  true,
  'trusted backend role can insert analysis snapshots'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.kael_documents', 'DELETE'),
  true,
  'authenticated has document delete privilege subject to RLS'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.kael_document_analyses', 'DELETE'),
  false,
  'analysis snapshots cannot be deleted directly'
);
select extensions.is(
  (select public from storage.buckets where id = 'kael-documents'),
  false,
  'document Storage bucket is private'
);
select extensions.is(
  (select file_size_limit from storage.buckets where id = 'kael-documents'),
  10485760::bigint,
  'Storage enforces the 10 MB file limit'
);
select extensions.is(
  (
    select count(*)::integer
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname in (
        'kael_document_objects_select_members',
        'kael_document_objects_insert_uploader',
        'kael_document_objects_delete_owners_or_uploader'
      )
  ),
  3,
  'Storage has separate tenant read, uploader insert and guarded delete policies'
);
select extensions.throws_ok(
  $$
    insert into public.kael_documents (
      id, organization_id, uploaded_by, original_filename, file_format,
      mime_type, size_bytes, sha256, storage_path
    )
    values (
      '41000000-0000-4000-8000-000000000004',
      '31000000-0000-4000-8000-000000000001',
      '21000000-0000-4000-8000-000000000001',
      'missing-object.csv', 'csv', 'text/csv', 64,
      repeat('d', 64),
      '31000000-0000-4000-8000-000000000001/21000000-0000-4000-8000-000000000001/41000000-0000-4000-8000-000000000004.csv'
    )
  $$,
  '23514',
  'KAEL_STORAGE_OBJECT_OWNER_MISMATCH',
  'document metadata insert requires a matching user-owned Storage object'
);
select extensions.throws_ok(
  $$
    insert into public.kael_document_analyses (
      document_id, organization_id, analyzed_by, engine_version, result
    )
    values (
      '41000000-0000-4000-8000-000000000001',
      '31000000-0000-4000-8000-000000000001',
      '21000000-0000-4000-8000-000000000002',
      'analysis-test-v1',
      '{"filename":"forged-by-other-tenant.csv","sheets":[]}'::jsonb
    )
  $$,
  '42501',
  'KAEL_ANALYSIS_ACTOR_NOT_ACTIVE_MEMBER',
  'analysis snapshots require an active member of their tenant'
);

set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '21000000-0000-4000-8000-000000000001',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"21000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',
  true
);

select extensions.is(
  private.has_org_role('31000000-0000-4000-8000-000000000001', null),
  true,
  'tenant A owner has active tenant access'
);
select extensions.is(
  private.has_org_role('31000000-0000-4000-8000-000000000002', null),
  false,
  'tenant A owner has no access to tenant B'
);
select extensions.is(
  (select count(*)::integer from public.kael_documents),
  1,
  'tenant A sees only its own document'
);
select extensions.is(
  (select count(*)::integer from public.kael_document_analyses),
  1,
  'tenant A sees only its own analysis'
);
select extensions.is(
  (
    with deleted as (
      delete from public.kael_documents
      where id = '41000000-0000-4000-8000-000000000002'
      returning id
    )
    select count(*)::integer from deleted
  ),
  0,
  'tenant A cannot delete tenant B document metadata'
);

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '21000000-0000-4000-8000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"21000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',
  true
);

select extensions.is(
  private.has_org_role('31000000-0000-4000-8000-000000000001', null),
  false,
  'tenant B owner has no access to tenant A'
);
select extensions.is(
  private.has_org_role('31000000-0000-4000-8000-000000000002', null),
  true,
  'tenant B owner has active tenant access'
);
select extensions.is(
  (select count(*)::integer from public.kael_documents),
  1,
  'tenant B sees only its own document'
);
select extensions.is(
  (select count(*)::integer from public.kael_document_analyses),
  1,
  'tenant B sees only its own analysis'
);

reset role;
select * from extensions.finish();
rollback;
