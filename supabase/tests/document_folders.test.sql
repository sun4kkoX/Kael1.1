-- Folder CRUD, cross-tenant isolation, document moves and preserved versions.
begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(18);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
values
  (
    '71000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'folder-owner-a@example.test', '',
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
    '71000000-0000-4000-8000-000000000002',
    'authenticated', 'authenticated', 'folder-owner-b@example.test', '',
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
    '72000000-0000-4000-8000-000000000001',
    'Folder tenant A', 'folder-tenant-a',
    '71000000-0000-4000-8000-000000000001'
  ),
  (
    '72000000-0000-4000-8000-000000000002',
    'Folder tenant B', 'folder-tenant-b',
    '71000000-0000-4000-8000-000000000002'
  );

insert into public.organization_memberships (
  organization_id, user_id, member_role, status, invited_by, accepted_at
)
values
  (
    '72000000-0000-4000-8000-000000000001',
    '71000000-0000-4000-8000-000000000001',
    'owner', 'active',
    '71000000-0000-4000-8000-000000000001', clock_timestamp()
  ),
  (
    '72000000-0000-4000-8000-000000000002',
    '71000000-0000-4000-8000-000000000002',
    'owner', 'active',
    '71000000-0000-4000-8000-000000000002', clock_timestamp()
  );

select extensions.ok(
  to_regclass('public.kael_document_folders_created_by_idx') is not null,
  'folder creator foreign key has a supporting index'
);

create temporary table folder_a as
select *
from public.create_kael_document_folder(
  '72000000-0000-4000-8000-000000000001',
  '71000000-0000-4000-8000-000000000001',
  'Financeiro'
);

select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'public.kael_document_folders'::regclass),
  'document folders have RLS enabled'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.kael_document_folders', 'INSERT'),
  false,
  'authenticated users cannot insert folders directly'
);
select extensions.is(
  has_function_privilege(
    'service_role',
    'public.create_kael_document_folder(uuid,uuid,text)',
    'EXECUTE'
  ),
  true,
  'trusted backend can create tenant folders'
);
select extensions.is(
  has_function_privilege(
    'authenticated',
    'public.create_kael_document_folder(uuid,uuid,text)',
    'EXECUTE'
  ),
  false,
  'browser clients cannot call the privileged folder creation RPC'
);

select extensions.throws_ok(
  $$select * from public.create_kael_document_folder(
    '72000000-0000-4000-8000-000000000001',
    '71000000-0000-4000-8000-000000000001',
    'financeiro'
  )$$,
  '23505',
  null,
  'folder names are unique case-insensitively within an organization'
);

select extensions.throws_ok(
  $$select * from public.create_kael_document_folder(
    '72000000-0000-4000-8000-000000000001',
    '71000000-0000-4000-8000-000000000001',
    'Relatórios/2026'
  )$$,
  '22023',
  'KAEL_DOCUMENT_FOLDER_INPUT_INVALID',
  'folder names cannot contain path separators'
);

select extensions.throws_ok(
  $$select * from public.create_kael_document_folder(
    '72000000-0000-4000-8000-000000000002',
    '71000000-0000-4000-8000-000000000001',
    'Cross tenant'
  )$$,
  '42501',
  'KAEL_DOCUMENT_ORGANIZATION_ACCESS_DENIED',
  'a member cannot create folders in another tenant'
);

create temporary table doc as
select document_id
from public.save_kael_document_version(
  '72000000-0000-4000-8000-000000000001',
  '71000000-0000-4000-8000-000000000001',
  null,
  '73000000-0000-4000-8000-000000000001',
  'Resumo financeiro',
  'spreadsheet',
  '{"schema_version":1,"sheets":[{"name":"Resumo","columns":["Item"],"rows":[["Receita"]]}]}'::jsonb,
  null
);

select extensions.lives_ok(
  format(
    'select * from public.move_kael_document_to_folder(%L,%L,%L,%L)',
    '72000000-0000-4000-8000-000000000001',
    '71000000-0000-4000-8000-000000000001',
    (select document_id from doc),
    (select folder_id from folder_a)
  ),
  'a tenant member can move a document into an organization folder'
);

select extensions.is(
  (
    select folder_id
    from public.kael_documents
    where id = (select document_id from doc)
  ),
  (select folder_id from folder_a),
  'document folder assignment is persisted'
);

select extensions.throws_ok(
  format(
    'select * from public.move_kael_document_to_folder(%L,%L,%L,%L)',
    '72000000-0000-4000-8000-000000000002',
    '71000000-0000-4000-8000-000000000002',
    (select document_id from doc),
    null
  ),
  'P0002',
  'KAEL_DOCUMENT_NOT_FOUND',
  'a different tenant cannot move the document'
);

select extensions.lives_ok(
  format(
    'select * from public.rename_kael_document_folder(%L,%L,%L,%L)',
    '72000000-0000-4000-8000-000000000001',
    '71000000-0000-4000-8000-000000000001',
    (select folder_id from folder_a),
    'Planejamento'
  ),
  'folder can be renamed by an active tenant member'
);

select extensions.is(
  (
    select name
    from public.kael_document_folders
    where id = (select folder_id from folder_a)
  ),
  'Planejamento',
  'folder rename is persisted'
);

select extensions.lives_ok(
  format(
    'select public.delete_kael_document_folder(%L,%L,%L)',
    '72000000-0000-4000-8000-000000000001',
    '71000000-0000-4000-8000-000000000001',
    (select folder_id from folder_a)
  ),
  'folder can be deleted without deleting documents'
);

select extensions.is(
  (
    select folder_id
    from public.kael_documents
    where id = (select document_id from doc)
  ),
  null::uuid,
  'deleting a folder returns its documents to the root'
);

select extensions.is(
  (
    select count(*)::integer
    from public.kael_document_versions
    where document_id = (select document_id from doc)
  ),
  1,
  'deleting a folder preserves document history'
);

set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '71000000-0000-4000-8000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',
  true
);
select extensions.is(
  (
    select count(*)::integer
    from public.kael_document_folders
    where organization_id = '72000000-0000-4000-8000-000000000001'
  ),
  0,
  'tenant B cannot list tenant A folders'
);
reset role;

select extensions.throws_ok(
  $$select * from public.move_kael_document_to_folder(
    '72000000-0000-4000-8000-000000000001',
    '71000000-0000-4000-8000-000000000001',
    '74000000-0000-4000-8000-000000000001',
    null
  )$$,
  'P0002',
  'KAEL_DOCUMENT_NOT_FOUND',
  'moving a missing document is rejected'
);

select * from extensions.finish();
rollback;
