-- Behavioral RLS tests for the multi-tenant foundation.
-- Run only in a disposable local/preview database:
--   supabase test db
-- Fixtures and tenant rows are rolled back at the end of this file.

begin;

create extension if not exists pgtap with schema extensions;

select extensions.plan(35);

-- Two isolated, synthetic Auth users. These records exist only for this
-- transaction and are removed by ROLLBACK.
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
values
  (
    '20000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'rls-user-a@example.test', '',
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
    '20000000-0000-4000-8000-000000000002',
    'authenticated', 'authenticated', 'rls-user-b@example.test', '',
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

insert into private.account_plan_entitlements (
  account_id, plan_key, subscription_status, period_starts_at, period_ends_at
)
values
  (
    '20000000-0000-4000-8000-000000000001',
    'enterprise', 'active', clock_timestamp(), clock_timestamp() + interval '30 days'
  ),
  (
    '20000000-0000-4000-8000-000000000002',
    'enterprise', 'active', clock_timestamp(), clock_timestamp() + interval '30 days'
  );

insert into public.organizations (id, name, slug, created_by)
values
  (
    '30000000-0000-4000-8000-000000000001',
    'Tenant A', 'tenant-a-test',
    '20000000-0000-4000-8000-000000000001'
  ),
  (
    '30000000-0000-4000-8000-000000000002',
    'Tenant B', 'tenant-b-test',
    '20000000-0000-4000-8000-000000000002'
  );

insert into public.organization_memberships (
  organization_id, user_id, member_role, status, invited_by, accepted_at
)
values
  (
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    'owner', 'active',
    '20000000-0000-4000-8000-000000000001',
    clock_timestamp()
  ),
  (
    '30000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000002',
    'owner', 'active',
    '20000000-0000-4000-8000-000000000002',
    clock_timestamp()
  );

select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'public.organizations'::regclass),
  'organizations has RLS enabled'
);
select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'public.organization_memberships'::regclass),
  'organization_memberships has RLS enabled'
);
select extensions.is(
  has_table_privilege('anon', 'public.organizations', 'SELECT'),
  false,
  'anon cannot read organizations'
);
select extensions.is(
  has_table_privilege('anon', 'public.organizations', 'INSERT'),
  false,
  'anon cannot create organizations directly'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.organizations', 'SELECT'),
  true,
  'authenticated can query organizations through RLS'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.organizations', 'INSERT'),
  false,
  'authenticated cannot bypass create_organization'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.organizations', 'DELETE'),
  false,
  'authenticated cannot delete organizations directly'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.organization_memberships', 'SELECT'),
  true,
  'authenticated can query memberships through RLS'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.organization_memberships', 'INSERT'),
  false,
  'authenticated cannot insert memberships directly'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.organization_memberships', 'UPDATE'),
  false,
  'authenticated cannot change membership roles directly'
);
select extensions.is(
  has_table_privilege('authenticated', 'public.organization_memberships', 'DELETE'),
  false,
  'authenticated cannot delete memberships directly'
);
select extensions.is(
  has_function_privilege('authenticated', 'private.has_org_role(uuid,text[])', 'EXECUTE'),
  true,
  'authenticated can use the private RLS helper'
);
select extensions.is(
  has_function_privilege('anon', 'private.has_org_role(uuid,text[])', 'EXECUTE'),
  false,
  'anon cannot execute the private RLS helper'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.create_organization(text,text)', 'EXECUTE'),
  false,
  'authenticated cannot create organizations until quota controls are implemented'
);
select extensions.is(
  has_function_privilege('anon', 'public.create_organization(text,text)', 'EXECUTE'),
  false,
  'anon cannot create an organization'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.invite_organization_member(uuid,uuid,text)', 'EXECUTE'),
  true,
  'authenticated can use the invitation RPC'
);
select extensions.is(
  has_function_privilege('anon', 'public.invite_organization_member(uuid,uuid,text)', 'EXECUTE'),
  false,
  'anon cannot invite organization members'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.accept_organization_invitation(uuid)', 'EXECUTE'),
  true,
  'authenticated can accept an invitation'
);
select extensions.is(
  has_function_privilege('anon', 'public.accept_organization_invitation(uuid)', 'EXECUTE'),
  false,
  'anon cannot accept invitations'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.remove_organization_member(uuid,uuid)', 'EXECUTE'),
  true,
  'authenticated can request membership removal through the guarded RPC'
);
select extensions.is(
  has_function_privilege('anon', 'public.remove_organization_member(uuid,uuid)', 'EXECUTE'),
  false,
  'anon cannot remove organization members'
);

-- User A: can see its own tenant only, before any invitation is accepted.
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '20000000-0000-4000-8000-000000000001',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',
  true
);

select extensions.is(
  private.has_org_role('30000000-0000-4000-8000-000000000001', null),
  true,
  'user A has active access to tenant A'
);
select extensions.is(
  private.has_org_role('30000000-0000-4000-8000-000000000002', null),
  false,
  'user A has no access to tenant B'
);
select extensions.is(
  (select count(*)::integer from public.organizations),
  1,
  'user A sees only one organization'
);
select extensions.is(
  (select count(*)::integer from public.organization_memberships),
  1,
  'user A sees only its own membership'
);
create temporary table kael_test_update_count (rows_affected integer);
with changed as (
  update public.organizations
  set name = 'Unauthorized change'
  where id = '30000000-0000-4000-8000-000000000002'
  returning id
)
insert into kael_test_update_count
select count(*)::integer from changed;

select extensions.is(
  (select rows_affected from kael_test_update_count),
  0,
  'user A cannot update tenant B'
);
drop table kael_test_update_count;

select extensions.lives_ok(
  $$select public.invite_organization_member(
      '30000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000002',
      'member'
    )$$,
  'owner A can invite user B as a member'
);

-- User B can preview its pending invitation but cannot use the tenant yet.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '20000000-0000-4000-8000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',
  true
);

select extensions.is(
  private.has_org_role('30000000-0000-4000-8000-000000000001', null),
  false,
  'pending invitation does not grant tenant access'
);
select extensions.is(
  (select count(*)::integer from public.organizations),
  2,
  'invitee can preview its invited organization and its own tenant'
);
select extensions.is(
  (select count(*)::integer from public.organization_memberships),
  2,
  'user B sees only its own active membership and pending invitation'
);

select extensions.lives_ok(
  $$select public.accept_organization_invitation(
      '30000000-0000-4000-8000-000000000001'
    )$$,
  'user B can accept only its own invitation'
);
select extensions.is(
  private.has_org_role('30000000-0000-4000-8000-000000000001', null),
  true,
  'accepted invitation grants active access to tenant A'
);
create temporary table kael_member_update_count (rows_affected integer);
with changed as (
  update public.organizations
  set name = 'Member attempted owner edit'
  where id = '30000000-0000-4000-8000-000000000001'
  returning id
)
insert into kael_member_update_count
select count(*)::integer from changed;

select extensions.is(
  (select rows_affected from kael_member_update_count),
  0,
  'ordinary member cannot update organization settings'
);
drop table kael_member_update_count;
select extensions.throws_ok(
  $$select public.invite_organization_member(
      '30000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000001',
      'admin'
    )$$,
  '42501',
  'Only an organization owner can invite an admin.',
  'ordinary member cannot invite an admin'
);

-- Acceptance in tenant A never grants visibility into tenant B.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '20000000-0000-4000-8000-000000000001',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',
  true
);

select extensions.is(
  (select count(*)::integer from public.organizations),
  1,
  'accepting a tenant A invitation does not expose tenant B to user A'
);

select * from extensions.finish();
rollback;
