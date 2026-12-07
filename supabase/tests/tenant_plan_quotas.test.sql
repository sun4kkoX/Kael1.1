-- KAEL plan catalog and quota enforcement tests.
-- Runs only against the disposable local database created by CI.
begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(56);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
select
  ('a1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'authenticated', 'authenticated',
  'plan-quota-' || n::text || '@example.test', '',
  clock_timestamp(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('kael_legal_acknowledgement',
    jsonb_build_object('accepted', true, 'action', 'draft_acknowledgement',
      'terms_version', '0.2-draft-2026-12-06',
      'privacy_version', '0.2-draft-2026-12-06')),
  clock_timestamp(), clock_timestamp(), false, false
from generate_series(1, 17) as users(n);

-- The database catalog mirrors the accepted launch proposal.
select extensions.is(
  (select price_brl_cents from private.kael_plan_catalog where plan_key='essential'),
  9700,
  'Essencial catalog price is R$ 97'
);
select extensions.is(
  (select max_organizations from private.kael_plan_catalog where plan_key='essential'),
  1,
  'Essencial allows one organization'
);
select extensions.is(
  (select max_members_per_organization from private.kael_plan_catalog where plan_key='essential'),
  1,
  'Essencial allows one user, including the owner'
);
select extensions.is(
  (select monthly_ai_operations from private.kael_plan_catalog where plan_key='essential'),
  50,
  'Essencial catalog records 50 monthly AI operations'
);
select extensions.is(
  (select price_brl_cents from private.kael_plan_catalog where plan_key='professional'),
  24700,
  'Profissional catalog price is R$ 247'
);
select extensions.is(
  (select max_members_per_organization from private.kael_plan_catalog where plan_key='professional'),
  5,
  'Profissional allows five users, including the owner'
);
select extensions.is(
  (select monthly_ai_operations from private.kael_plan_catalog where plan_key='professional'),
  200,
  'Profissional catalog records 200 monthly AI operations'
);
select extensions.is(
  (select price_brl_cents from private.kael_plan_catalog where plan_key='enterprise'),
  59700,
  'Empresarial catalog price is R$ 597'
);
select extensions.is(
  (select max_organizations from private.kael_plan_catalog where plan_key='enterprise'),
  3,
  'Empresarial allows three organizations'
);
select extensions.is(
  (select max_members_per_organization from private.kael_plan_catalog where plan_key='enterprise'),
  15,
  'Empresarial allows fifteen users per organization'
);
select extensions.is(
  (select monthly_ai_operations from private.kael_plan_catalog where plan_key='enterprise'),
  600,
  'Empresarial catalog records 600 monthly AI operations'
);

-- Internal catalog and entitlements are inaccessible directly.
select extensions.is(
  has_table_privilege('authenticated', 'private.kael_plan_catalog', 'SELECT'),
  false,
  'authenticated cannot read the internal plan catalog'
);
select extensions.is(
  has_table_privilege('authenticated', 'private.account_plan_entitlements', 'SELECT'),
  false,
  'authenticated cannot read account entitlements'
);
select extensions.is(
  has_table_privilege('service_role', 'private.kael_plan_catalog', 'SELECT'),
  false,
  'service_role cannot read the plan catalog directly'
);
select extensions.is(
  has_table_privilege('service_role', 'private.account_plan_entitlements', 'SELECT'),
  false,
  'service_role cannot read account entitlements directly'
);

-- The trusted API functions are executable only by the server role.
select extensions.is(
  has_function_privilege('service_role', 'public.set_kael_account_plan(uuid,text,text,timestamptz,timestamptz)', 'EXECUTE'),
  true,
  'service_role can provision an account plan'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.set_kael_account_plan(uuid,text,text,timestamptz,timestamptz)', 'EXECUTE'),
  false,
  'authenticated cannot provision its own plan'
);
select extensions.is(
  has_function_privilege('anon', 'public.set_kael_account_plan(uuid,text,text,timestamptz,timestamptz)', 'EXECUTE'),
  false,
  'anon cannot provision a plan'
);
select extensions.is(
  has_function_privilege('service_role', 'public.create_kael_organization_for_account(uuid,text,text)', 'EXECUTE'),
  true,
  'service_role can create an organization through the trusted RPC'
);
select extensions.is(
  has_function_privilege('authenticated', 'public.create_kael_organization_for_account(uuid,text,text)', 'EXECUTE'),
  false,
  'authenticated cannot call the trusted organization RPC'
);
select extensions.is(
  has_function_privilege('anon', 'public.create_kael_organization_for_account(uuid,text,text)', 'EXECUTE'),
  false,
  'anon cannot call the trusted organization RPC'
);

-- Active/trial entitlements must define the exact subscription billing period.
set local role service_role;
select extensions.throws_ok(
  $bill$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000017',
    'essential',
    'active',
    timestamptz '2026-12-04 12:00:00-03',
    null
  )$bill$,
  '22023',
  'KAEL_BILLING_PERIOD_REQUIRED',
  'active subscription cannot omit its period end'
);
select extensions.throws_ok(
  $bill$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000017',
    'essential',
    'active',
    null,
    timestamptz '2027-01-04 12:00:00-03'
  )$bill$,
  '22023',
  'KAEL_BILLING_PERIOD_REQUIRED',
  'active subscription cannot omit its period start'
);
select extensions.throws_ok(
  $bill$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000017',
    'essential',
    'active',
    timestamptz '2026-12-04 12:00:00-03',
    timestamptz '2026-12-04 12:00:00-03'
  )$bill$,
  '22023',
  'KAEL_BILLING_PERIOD_INVALID',
  'billing period end must be after its start'
);
select extensions.lives_ok(
  $bill$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000017',
    'essential',
    'active',
    timestamptz '2026-12-04 12:00:00-03',
    timestamptz '2027-01-04 12:00:00-03'
  )$bill$,
  'monthly billing period can run from purchase day four to day four'
);
reset role;

select extensions.is(
  (
    select to_char(
      period_starts_at at time zone 'America/Sao_Paulo',
      'YYYY-MM-DD HH24:MI:SS'
    )
    from private.account_plan_entitlements
    where account_id = 'a1000000-0000-4000-8000-000000000017'
  ),
  '2026-12-04 12:00:00',
  'subscription billing period preserves the purchase anniversary start'
);
select extensions.is(
  (
    select to_char(
      period_ends_at at time zone 'America/Sao_Paulo',
      'YYYY-MM-DD HH24:MI:SS'
    )
    from private.account_plan_entitlements
    where account_id = 'a1000000-0000-4000-8000-000000000017'
  ),
  '2027-01-04 12:00:00',
  'subscription billing period closes on the following purchase anniversary'
);

-- Trials must have an explicit end date; a missing end cannot create
-- an indefinite trial subscription.
set local role service_role;
select extensions.throws_ok(
  $$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000001',
    'essential',
    'trialing',
    clock_timestamp(),
    null
  )$$,
  '22023',
  'KAEL_TRIAL_END_REQUIRED',
  'server cannot provision an indefinite trial'
);
reset role;

-- Provision an Essencial subscription and create its one organization.
set local role service_role;
select extensions.lives_ok(
  $plan$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000001',
    'essential',
    'active',
    statement_timestamp(),
    statement_timestamp() + interval '1 month'
  )$plan$,
  'server can assign the Essencial plan'
);
select extensions.lives_ok(
  $$select public.create_kael_organization_for_account(
    'a1000000-0000-4000-8000-000000000001',
    'Essencial quota test',
    'essential-quota-test'
  )$$,
  'Essencial account can create its first organization'
);
reset role;

-- The owner is the sole Essencial seat; even one pending invitation is denied.
set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok(
  $$select public.invite_organization_member(
    (select id from public.organizations where slug='essential-quota-test'),
    'a1000000-0000-4000-8000-000000000002',
    'member'
  )$$,
  'P0001',
  'KAEL_MEMBER_QUOTA_REACHED',
  'Essencial owner cannot invite a second user'
);
reset role;

select extensions.is(
  (select count(*)::integer from public.organization_memberships
   where organization_id=(select id from public.organizations where slug='essential-quota-test')),
  1,
  'failed Essencial invitation did not create another seat'
);

-- Upgrade in the test fixture to Profissional: owner plus four invitees = five.
set local role service_role;
select extensions.lives_ok(
  $plan$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000001',
    'professional',
    'active',
    statement_timestamp(),
    statement_timestamp() + interval '1 month'
  )$plan$,
  'server can upgrade the account to Profissional'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select extensions.lives_ok(
  $$select public.invite_organization_member((select id from public.organizations where slug='essential-quota-test'),'a1000000-0000-4000-8000-000000000002','member')$$,
  'Profissional permits the second user'
);
select extensions.lives_ok(
  $$select public.invite_organization_member((select id from public.organizations where slug='essential-quota-test'),'a1000000-0000-4000-8000-000000000003','member')$$,
  'Profissional permits the third user'
);
select extensions.lives_ok(
  $$select public.invite_organization_member((select id from public.organizations where slug='essential-quota-test'),'a1000000-0000-4000-8000-000000000004','member')$$,
  'Profissional permits the fourth user'
);
select extensions.lives_ok(
  $$select public.invite_organization_member((select id from public.organizations where slug='essential-quota-test'),'a1000000-0000-4000-8000-000000000005','member')$$,
  'Profissional permits the fifth user'
);
select extensions.throws_ok(
  $$select public.invite_organization_member((select id from public.organizations where slug='essential-quota-test'),'a1000000-0000-4000-8000-000000000006','member')$$,
  'P0001',
  'KAEL_MEMBER_QUOTA_REACHED',
  'Profissional rejects a sixth user'
);
reset role;

select extensions.is(
  (select count(*)::integer from public.organization_memberships
   where organization_id=(select id from public.organizations where slug='essential-quota-test')
     and status in ('active','invited','suspended')),
  5,
  'pending invitations reserve seats and the five-seat cap is exact'
);

set local role service_role;
select extensions.throws_ok(
  $$select public.create_kael_organization_for_account(
    'a1000000-0000-4000-8000-000000000001',
    'Second Professional Org',
    'professional-org-two'
  )$$,
  'P0001',
  'KAEL_ORGANIZATION_QUOTA_REACHED',
  'Profissional cannot create a second organization'
);
select extensions.lives_ok(
  $plan$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000001',
    'enterprise',
    'active',
    statement_timestamp(),
    statement_timestamp() + interval '1 month'
  )$plan$,
  'server can upgrade the account to Empresarial'
);
select extensions.lives_ok(
  $$select public.create_kael_organization_for_account(
    'a1000000-0000-4000-8000-000000000001',
    'Enterprise Org Two',
    'enterprise-org-two'
  )$$,
  'Empresarial can create a second organization'
);

-- Seat allocation must be exercised as the authenticated owner. The service
-- role intentionally has no direct SELECT privilege on tenant tables.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);

-- The Enterprise cap is 15 seats, including the owner. Ten additional
-- invitations fill seats 6 through 15 after the five Profissional seats.
select extensions.lives_ok(
  $sql$
  do $block$
  declare
    v_user_number integer;
    v_organization_id uuid;
  begin
    select id into v_organization_id
    from public.organizations
    where slug = 'essential-quota-test';

    for v_user_number in 7..16 loop
      perform public.invite_organization_member(
        v_organization_id,
        ('a1000000-0000-4000-8000-' || lpad(v_user_number::text, 12, '0'))::uuid,
        'member'
      );
    end loop;
  end;
  $block$;
  $sql$,
  'Empresarial can fill the remaining ten seats up to fifteen'
);
select extensions.throws_ok(
  $$select public.invite_organization_member(
    (select id from public.organizations where slug='essential-quota-test'),
    'a1000000-0000-4000-8000-000000000017',
    'member'
  )$$,
  'P0001',
  'KAEL_MEMBER_QUOTA_REACHED',
  'Empresarial rejects a sixteenth user'
);
select extensions.is(
  (select count(*)::integer from public.organization_memberships
   where organization_id=(select id from public.organizations where slug='essential-quota-test')
     and status in ('active','invited','suspended')),
  15,
  'Empresarial seat count stops exactly at fifteen'
);

-- Organization creation remains a server-only operation.
reset role;
set local role service_role;
select extensions.lives_ok(
  $$select public.create_kael_organization_for_account(
    'a1000000-0000-4000-8000-000000000001',
    'Enterprise Org Three',
    'enterprise-org-three'
  )$$,
  'Empresarial can create a third organization'
);
select extensions.throws_ok(
  $$select public.create_kael_organization_for_account(
    'a1000000-0000-4000-8000-000000000001',
    'Enterprise Org Four',
    'enterprise-org-four'
  )$$,
  'P0001',
  'KAEL_ORGANIZATION_QUOTA_REACHED',
  'Empresarial rejects a fourth organization'
);

-- Count only through the owner session, which is allowed to see its own tenants.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);

select extensions.is(
  (select count(*)::integer from public.organizations
   where created_by='a1000000-0000-4000-8000-000000000001'),
  3,
  'account organization count never exceeds three'
);

-- Subscription provisioning and cancellation remain server-only.
reset role;
set local role service_role;
select extensions.lives_ok(
  $$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000001',
    'enterprise',
    'canceled'
  )$$,
  'server can mark the subscription canceled'
);
select extensions.throws_ok(
  $$select public.create_kael_organization_for_account(
    'a1000000-0000-4000-8000-000000000001',
    'Canceled Org',
    'canceled-org'
  )$$,
  'P0001',
  'KAEL_ACTIVE_PLAN_REQUIRED',
  'canceled plan cannot create another organization'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok(
  $accept_invitation$select public.invite_organization_member(
    (select id from public.organizations where slug='essential-quota-test'),
    'a1000000-0000-4000-8000-000000000007',
    'member'
  )$accept_invitation$,
  'P0001',
  'KAEL_ACTIVE_PLAN_REQUIRED',
  'canceled plan cannot add new members'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok(
  $accept_invitation$select public.accept_organization_invitation(
    (select id from public.organizations where slug='essential-quota-test')
  )$accept_invitation$,
  'P0001',
  'KAEL_ACTIVE_PLAN_REQUIRED',
  'canceled plan cannot activate a previously reserved invitation'
);
reset role;
reset role;

-- An active downgrade must not let an already-invited member push the
-- organization beyond the lower seat limit.
set local role service_role;
select extensions.lives_ok(
  $plan_assignment$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000001',
    'essential',
    'active',
    statement_timestamp(),
    statement_timestamp() + interval '1 month'
  )$plan_assignment$,
  'server can downgrade the fixture account to Essencial'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok(
  $accept_invitation$select public.accept_organization_invitation(
    (select id from public.organizations where slug='essential-quota-test')
  )$accept_invitation$,
  'P0001',
  'KAEL_MEMBER_QUOTA_REACHED',
  'downgraded plan blocks acceptance while reserved seats exceed its limit'
);
reset role;

-- Restoring the Empresarial plan allows the pending invitation to be accepted.
set local role service_role;
select extensions.lives_ok(
  $plan_assignment$select public.set_kael_account_plan(
    'a1000000-0000-4000-8000-000000000001',
    'enterprise',
    'active',
    statement_timestamp(),
    statement_timestamp() + interval '1 month'
  )$plan_assignment$,
  'server can restore the Empresarial plan'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select extensions.lives_ok(
  $accept_invitation$select public.accept_organization_invitation(
    (select id from public.organizations where slug='essential-quota-test')
  )$accept_invitation$,
  'invited member can accept after subscription and seat quota are valid'
);
reset role;

select * from extensions.finish();
rollback;
