-- Development workspace provisioning remains internal and separate from billing.
begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(23);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
values
  (
    'a2000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'dev-admin@example.test', '',
    clock_timestamp(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"kael_legal_acknowledgement":{"accepted":true,"action":"draft_acknowledgement","terms_version":"0.2-draft-2026-12-06","privacy_version":"0.2-draft-2026-12-06"}}'::jsonb,
    clock_timestamp(), clock_timestamp(), false, false
  ),
  (
    'a2000000-0000-4000-8000-000000000002',
    'authenticated', 'authenticated', 'dev-user@example.test', '',
    clock_timestamp(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"kael_legal_acknowledgement":{"accepted":true,"action":"draft_acknowledgement","terms_version":"0.2-draft-2026-12-06","privacy_version":"0.2-draft-2026-12-06"}}'::jsonb,
    clock_timestamp(), clock_timestamp(), false, false
  );

insert into private.platform_admins (slot, user_id)
values (1, 'a2000000-0000-4000-8000-000000000001');

select extensions.ok(
  (select relrowsecurity
   from pg_class where oid = 'private.kael_development_organizations'::regclass),
  'development registry has RLS enabled'
);
select extensions.is(
  has_table_privilege('authenticated', 'private.kael_development_organizations', 'SELECT'),
  false,
  'authenticated cannot inspect the development registry'
);
select extensions.is(
  has_table_privilege('service_role', 'private.kael_development_organizations', 'SELECT'),
  false,
  'service_role cannot read the development registry directly'
);
select extensions.is(
  has_table_privilege('anon', 'private.kael_development_organizations', 'SELECT'),
  false,
  'anon cannot read the development registry'
);
select extensions.is(
  has_function_privilege('service_role', 'public.create_kael_free_development_organization_for_admin(uuid,text,text)', 'EXECUTE'),
  true,
  'service_role can invoke the trusted development RPC'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.create_kael_free_development_organization_for_admin(uuid,text,text)', 'EXECUTE'),
  false,
  'authenticated cannot invoke the development RPC'
);
select extensions.is(
  has_function_privilege('anon', 'public.create_kael_free_development_organization_for_admin(uuid,text,text)', 'EXECUTE'),
  false,
  'anon cannot invoke the development RPC'
);
select extensions.ok(
  (select prosecdef
   from pg_proc
   where oid = 'public.create_kael_free_development_organization_for_admin(uuid,text,text)'::regprocedure),
  'RPC uses a controlled security-definer boundary'
);
select extensions.ok(
  (select 'search_path=""' = any(proconfig)
   from pg_proc
   where oid = 'public.create_kael_free_development_organization_for_admin(uuid,text,text)'::regprocedure),
  'RPC has an empty search_path'
);

set local role service_role;
select extensions.throws_ok(
  $$select public.create_kael_free_development_organization_for_admin(
    'a2000000-0000-4000-8000-000000000002',
    'Non Admin Workspace',
    'non-admin-workspace'
  )$$,
  '42501',
  'KAEL_DEVELOPMENT_ADMIN_REQUIRED',
  'server cannot provision a development workspace for a non-admin account'
);
select extensions.lives_ok(
  $$select public.create_kael_free_development_organization_for_admin(
    'a2000000-0000-4000-8000-000000000001',
    'KAEL Internal Test',
    'kael-internal-test'
  )$$,
  'allowlisted platform admin can create its development workspace'
);
select extensions.throws_ok(
  $$select public.create_kael_free_development_organization_for_admin(
    'a2000000-0000-4000-8000-000000000001',
    'Second Workspace',
    'second-development-workspace'
  )$$,
  'P0001',
  'KAEL_DEVELOPMENT_ORGANIZATION_ALREADY_EXISTS',
  'admin cannot create a second development workspace'
);
reset role;

select extensions.is(
  (select count(*)::integer
   from private.kael_development_organizations),
  1,
  'exactly one internal development registry row is created'
);
select extensions.is(
  (select count(*)::integer
   from public.organization_memberships
   where organization_id = (
     select organization_id
     from private.kael_development_organizations
     where admin_user_id = 'a2000000-0000-4000-8000-000000000001'
   )
     and member_role = 'owner'
     and status = 'active'),
  1,
  'workspace starts with exactly one active owner'
);
select extensions.is(
  (select count(*)::integer
   from private.account_plan_entitlements
   where account_id = 'a2000000-0000-4000-8000-000000000001'),
  0,
  'development provisioning does not create a commercial entitlement'
);
select extensions.is(
  (select count(*)::integer
   from private.kael_plan_catalog),
  3,
  'development provisioning does not add a public or zero-price commercial plan'
);

-- Admin identity alone does not grant membership; the provisioned workspace
-- grants access only through its explicit owner membership.
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  'a2000000-0000-4000-8000-000000000001',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"a2000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',
  true
);
select extensions.is(
  public.is_platform_admin(),
  true,
  'allowlisted account remains a platform administrator'
);
select extensions.is(
  (select count(*)::integer from public.organizations
   where slug = 'kael-internal-test'),
  1,
  'development owner can see its organization through tenant RLS'
);
select extensions.is(
  private.has_org_role(
    (select id from public.organizations where slug = 'kael-internal-test'),
    array['owner']::text[]
  ),
  true,
  'development access is granted by an explicit owner membership'
);
select extensions.throws_ok(
  $$select public.invite_organization_member(
    (select id from public.organizations where slug = 'kael-internal-test'),
    'a2000000-0000-4000-8000-000000000002',
    'member'
  )$$,
  'P0001',
  'KAEL_ACTIVE_PLAN_REQUIRED',
  'development workspace cannot invite extra members without a commercial plan'
);
reset role;

set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  'a2000000-0000-4000-8000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',
  true
);
select extensions.is(
  (select count(*)::integer from public.organizations),
  0,
  'a different user cannot see the development organization'
);
select extensions.is(
  private.has_org_role(
    '30000000-0000-4000-8000-000000000001',
    null
  ),
  false,
  'a different user receives no implicit development tenant role'
);
reset role;

-- No development plan was inserted into, or used to modify, the commercial
-- catalog or account entitlement records.
select extensions.is(
  (select count(*)::integer
   from private.kael_plan_catalog
   where plan_key not in ('essential', 'professional', 'enterprise')),
  0,
  'commercial plan keys remain unchanged'
);

select * from extensions.finish();
rollback;
