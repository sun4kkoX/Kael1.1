-- Regression tests for KAEL security remediation.
-- Run only against a disposable local/preview database after all migrations.
begin;

create extension if not exists pgtap with schema extensions;

select extensions.plan(35);

-- Synthetic accounts use the exact current draft versions. The production
-- legal trigger remains enabled and is not bypassed by test setup.
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
values
  (
    '40000000-0000-4000-8000-000000000001',
    'authenticated', 'authenticated', 'remediation-owner@example.test', '',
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
    '40000000-0000-4000-8000-000000000002',
    'authenticated', 'authenticated', 'remediation-member@example.test', '',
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
    '40000000-0000-4000-8000-000000000003',
    'authenticated', 'authenticated', 'remediation-outsider@example.test', '',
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
values (
  '50000000-0000-4000-8000-000000000001',
  'Remediation tenant',
  'remediation-tenant',
  '40000000-0000-4000-8000-000000000001'
);

insert into public.organization_memberships (
  organization_id, user_id, member_role, status, invited_by, accepted_at
)
values
  (
    '50000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'owner', 'active',
    '40000000-0000-4000-8000-000000000001',
    clock_timestamp()
  ),
  (
    '50000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000002',
    'member', 'active',
    '40000000-0000-4000-8000-000000000001',
    clock_timestamp()
  );

select extensions.ok(
  (select relforcerowsecurity from pg_class where oid = 'private.platform_admins'::regclass),
  'platform_admins enforces row-level security even for its table owner'
);
select extensions.is(
  (select prosecdef from pg_proc where oid = 'public.is_platform_admin()'::regprocedure),
  false,
  'platform admin check is SECURITY INVOKER'
);
select extensions.ok(
  has_function_privilege('authenticated', 'public.is_platform_admin()', 'EXECUTE'),
  'authenticated can call the platform admin check'
);
select extensions.ok(
  not has_function_privilege('anon', 'public.is_platform_admin()', 'EXECUTE'),
  'anon cannot call the platform admin check'
);
select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'public.organizations'::regclass),
  'organizations has RLS enabled'
);
select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'public.organization_memberships'::regclass),
  'organization memberships have RLS enabled'
);
select extensions.ok(
  has_function_privilege('authenticated', 'private.has_org_role(uuid,text[])', 'EXECUTE'),
  'authenticated can use the private tenant RLS helper'
);
select extensions.ok(
  not has_function_privilege('anon', 'private.has_org_role(uuid,text[])', 'EXECUTE'),
  'anon cannot use the private tenant RLS helper'
);

-- An anonymous Auth user maps to the authenticated Postgres role. The JWT
-- claim must therefore be checked by the helper itself.
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '40000000-0000-4000-8000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":true}',
  true
);
select extensions.is(
  private.has_org_role('50000000-0000-4000-8000-000000000001', null),
  false,
  'anonymous Auth users do not receive tenant roles'
);
reset role;

select extensions.ok(
  not has_function_privilege('authenticated', 'public.create_organization(text,text)', 'EXECUTE'),
  'authenticated cannot bypass the server-side organization quota gate'
);
select extensions.ok(
  not has_function_privilege('anon', 'public.create_organization(text,text)', 'EXECUTE'),
  'anon cannot create organizations'
);
select extensions.ok(
  not has_function_privilege('service_role', 'public.create_organization(text,text)', 'EXECUTE'),
  'organization creation remains disabled until a server route enforces quota'
);
select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'private.kael_login_attempts'::regclass),
  'login attempt counters have RLS enabled'
);
select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'private.kael_login_attempt_reservations'::regclass),
  'login reservations have RLS enabled'
);
select extensions.ok(
  (select relrowsecurity from pg_class where oid = 'private.kael_login_cleanup_state'::regclass),
  'global login cleanup state has RLS enabled'
);
select extensions.ok(
  not has_table_privilege('authenticated', 'private.kael_login_attempts', 'SELECT'),
  'authenticated cannot read login attempt counters directly'
);
select extensions.ok(
  not has_table_privilege('service_role', 'private.kael_login_attempts', 'SELECT'),
  'service_role cannot read login attempt counters directly'
);
select extensions.ok(
  not has_function_privilege('authenticated', 'public.kael_reserve_login_attempt(text)', 'EXECUTE'),
  'authenticated cannot reserve login attempts directly'
);
select extensions.ok(
  not has_function_privilege('anon', 'public.kael_reserve_login_attempt(text)', 'EXECUTE'),
  'anon cannot reserve login attempts'
);
select extensions.ok(
  has_function_privilege('service_role', 'public.kael_reserve_login_attempt(text)', 'EXECUTE'),
  'only the server role can reserve login attempts'
);
select extensions.ok(
  not has_function_privilege('authenticated', 'public.kael_complete_login_attempt(text,uuid,text)', 'EXECUTE'),
  'authenticated cannot complete login attempts directly'
);
select extensions.ok(
  not has_function_privilege('anon', 'public.kael_complete_login_attempt(text,uuid,text)', 'EXECUTE'),
  'anon cannot complete login attempts'
);
select extensions.ok(
  has_function_privilege('service_role', 'public.kael_complete_login_attempt(text,uuid,text)', 'EXECUTE'),
  'only the server role can complete login attempts'
);

-- A non-member must receive the same authorization failure regardless of
-- whether the target membership exists.
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '40000000-0000-4000-8000-000000000003',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"40000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":false}',
  true
);
select extensions.throws_ok(
  $$select public.remove_organization_member(
      '50000000-0000-4000-8000-000000000001',
      '40000000-0000-4000-8000-000000000002'
    )$$,
  '42501',
  'Insufficient organization permissions.',
  'non-member cannot probe an existing membership'
);
select extensions.throws_ok(
  $$select public.remove_organization_member(
      '50000000-0000-4000-8000-000000000001',
      '40000000-0000-4000-8000-000000000099'
    )$$,
  '42501',
  'Insufficient organization permissions.',
  'non-member receives the same error for a nonexistent membership'
);
reset role;

-- Verify that one login request can clean stale rows across identifiers,
-- not only the identifier currently attempting to sign in.
insert into private.kael_login_attempts (
  identifier_hash, failed_attempts, window_started_at, updated_at
)
values (
  repeat('a', 64), 0,
  clock_timestamp() - interval '2 days',
  clock_timestamp() - interval '2 days'
);
insert into private.kael_login_attempt_reservations (
  identifier_hash, created_at
)
values (
  repeat('a', 64),
  clock_timestamp() - interval '10 minutes'
);
update private.kael_login_cleanup_state
set last_cleanup_at = clock_timestamp() - interval '1 hour'
where singleton = true;

set local role service_role;
select public.kael_reserve_login_attempt(repeat('b', 64));
reset role;

select extensions.is(
  (select count(*)::integer
   from private.kael_login_attempt_reservations
   where identifier_hash = repeat('a', 64)),
  0,
  'global cleanup removes stale reservations for other identifiers'
);
select extensions.is(
  (select count(*)::integer
   from private.kael_login_attempts
   where identifier_hash = repeat('a', 64)),
  0,
  'global cleanup removes stale attempt rows for other identifiers'
);

select extensions.ok(
  not has_table_privilege('service_role', 'public.organizations', 'SELECT'),
  'service_role has no direct read permission on tenant organizations'
);
select extensions.ok(
  not has_table_privilege('service_role', 'public.organizations', 'TRUNCATE'),
  'service_role cannot truncate tenant organizations directly'
);
select extensions.ok(
  not has_table_privilege('service_role', 'public.organization_memberships', 'SELECT'),
  'service_role has no direct read permission on tenant memberships'
);
select extensions.ok(
  not has_function_privilege('service_role', 'private.has_org_role(uuid,text[])', 'EXECUTE'),
  'service_role cannot execute the tenant role helper directly'
);
select extensions.ok(
  not has_function_privilege('service_role', 'public.invite_organization_member(uuid,uuid,text)', 'EXECUTE'),
  'service_role cannot execute the invitation RPC directly'
);
select extensions.ok(
  not has_function_privilege('service_role', 'public.accept_organization_invitation(uuid)', 'EXECUTE'),
  'service_role cannot execute the invitation acceptance RPC directly'
);
select extensions.ok(
  not has_function_privilege('service_role', 'public.remove_organization_member(uuid,uuid)', 'EXECUTE'),
  'service_role cannot execute the member removal RPC directly'
);
select extensions.ok(
  not exists (
    select 1
    from pg_default_acl as defaults
    cross join lateral aclexplode(defaults.defaclacl) as privileges
    where defaults.defaclrole = 'postgres'::regrole
      and defaults.defaclnamespace = 'public'::regnamespace
      and defaults.defaclobjtype = 'r'
      and privileges.grantee in (
        0,
        'anon'::regrole::oid,
        'authenticated'::regrole::oid,
        'service_role'::regrole::oid
      )
      and privileges.privilege_type in (
        'TRUNCATE',
        'REFERENCES',
        'TRIGGER',
        'MAINTAIN'
      )
  ),
  'future public tables do not grant powerful default privileges to API roles or PUBLIC'
);

select * from extensions.finish();
rollback;
