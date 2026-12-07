-- Full tenant role matrix: invitations, acceptance, removal, visibility,
-- organization settings, and authorization locking.
-- Runs only against a disposable database; all fixtures roll back.
begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(62);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  is_sso_user, is_anonymous
)
select
  ('60000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'authenticated', 'authenticated',
  'tenant-role-' || n::text || '@example.test', '',
  clock_timestamp(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('kael_legal_acknowledgement',
    jsonb_build_object('accepted', true, 'action', 'draft_acknowledgement',
      'terms_version', '0.2-draft-2026-12-06',
      'privacy_version', '0.2-draft-2026-12-06')),
  clock_timestamp(), clock_timestamp(), false, false
from generate_series(1, 30) as users(n);

insert into public.organizations (id, name, slug, created_by)
values
  ('70000000-0000-4000-8000-000000000001','Role Matrix A','role-matrix-a','60000000-0000-4000-8000-000000000001'),
  ('70000000-0000-4000-8000-000000000002','Role Matrix B','role-matrix-b','60000000-0000-4000-8000-000000000008');

insert into private.account_plan_entitlements (
  account_id, plan_key, subscription_status, period_starts_at, period_ends_at
)
values
  ('60000000-0000-4000-8000-000000000001','enterprise','active',clock_timestamp(),clock_timestamp() + interval '30 days'),
  ('60000000-0000-4000-8000-000000000008','enterprise','active',clock_timestamp(),clock_timestamp() + interval '30 days');

-- A global platform admin is deliberately not a member of either tenant.
insert into private.platform_admins (slot, user_id)
values (1, '60000000-0000-4000-8000-000000000030');

insert into public.organization_memberships (
  organization_id, user_id, member_role, status, invited_by, accepted_at
)
values
  ('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','owner','active','60000000-0000-4000-8000-000000000001',clock_timestamp()),
  ('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000002','admin','active','60000000-0000-4000-8000-000000000001',clock_timestamp()),
  ('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000003','manager','active','60000000-0000-4000-8000-000000000001',clock_timestamp()),
  ('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000004','member','active','60000000-0000-4000-8000-000000000001',clock_timestamp()),
  ('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000005','manager','suspended','60000000-0000-4000-8000-000000000001',null),
  ('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000006','member','invited','60000000-0000-4000-8000-000000000001',null),
  ('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000008','owner','active','60000000-0000-4000-8000-000000000008',clock_timestamp()),
  ('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000009','admin','active','60000000-0000-4000-8000-000000000008',clock_timestamp()),
  ('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000010','manager','active','60000000-0000-4000-8000-000000000008',clock_timestamp()),
  ('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000011','member','active','60000000-0000-4000-8000-000000000008',clock_timestamp()),
  ('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000012','manager','active','60000000-0000-4000-8000-000000000008',clock_timestamp()),
  ('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000013','member','active','60000000-0000-4000-8000-000000000008',clock_timestamp()),
  ('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000014','admin','active','60000000-0000-4000-8000-000000000008',clock_timestamp());

create temporary table tenant_role_update_counts (
  actor_name text primary key,
  rows_affected integer not null
);
grant insert, select on tenant_role_update_counts to authenticated;

-- Owner invitations.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select extensions.lives_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000015','admin')$$,'owner can invite an admin');
select extensions.lives_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000016','manager')$$,'owner can invite a manager');
select extensions.lives_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000017','member')$$,'owner can invite a member');
reset role;

-- Admin invitations and escalation rejection.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select extensions.lives_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000018','manager')$$,'admin can invite a manager');
select extensions.lives_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000019','member')$$,'admin can invite a member');
select extensions.throws_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000021','admin')$$,'42501','Only an organization owner can invite an admin.','admin cannot invite another admin');
reset role;

-- Manager invitations and escalation rejection.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":false}',true);
select extensions.lives_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000020','member')$$,'manager can invite a member');
select extensions.throws_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000022','manager')$$,'42501','Only an owner or admin can invite a manager.','manager cannot invite another manager');
select extensions.throws_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000023','admin')$$,'42501','Only an organization owner can invite an admin.','manager cannot invite an admin');
reset role;

-- Member, suspended member, pending invitee and outsider cannot invite.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000004","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000024','member')$$,'42501','Insufficient organization permissions.','member cannot invite another member');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000005',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000005","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000025','member')$$,'42501','Insufficient organization permissions.','suspended manager cannot invite a member');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000006',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000006","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000026','member')$$,'42501','Insufficient organization permissions.','pending invitee cannot invite a member');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000007',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000007","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000027','member')$$,'42501','Insufficient organization permissions.','non-member cannot invite a member');
reset role;

-- Auth anonymous sessions use the authenticated Postgres role but must not
-- be treated as permanent organization members by privileged RPCs.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":true}',true);
select extensions.throws_ok(
  $$select public.invite_organization_member(
      '70000000-0000-4000-8000-000000000001',
      '60000000-0000-4000-8000-000000000029',
      'member'
    )$$,
  '42501',
  'Authenticated account required.',
  'anonymous Auth session cannot invite a member'
);
select extensions.throws_ok(
  $$select public.remove_organization_member(
      '70000000-0000-4000-8000-000000000002',
      '60000000-0000-4000-8000-000000000013'
    )$$,
  '42501',
  'Authenticated account required.',
  'anonymous Auth session cannot remove a tenant member'
);
reset role;

-- Self-invitation and owner-role assignment are rejected before any write.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','member')$$,'22023','Choose another registered user to invite.','user cannot invite itself');
select extensions.throws_ok($$select public.invite_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000028','owner')$$,'22023','Requested organization role is invalid.','RPC cannot create another owner invitation');
reset role;

-- An unrelated account cannot accept a pending invitation for a different user.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000030',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000030","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok($$select public.accept_organization_invitation('70000000-0000-4000-8000-000000000001')$$,'P0002','No pending invitation exists for this account.','non-invitee cannot accept another users invitation');
reset role;

-- A platform administrator has platform-level authority only. It does not
-- create an implicit membership in any customer organization.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000030',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000030","role":"authenticated","is_anonymous":false}',true);
select extensions.is(
  public.is_platform_admin(),
  true,
  'allowlisted user is recognized as a platform administrator'
);
select extensions.is(
  private.has_org_role('70000000-0000-4000-8000-000000000001', null),
  false,
  'platform administrator has no implicit tenant role'
);
select extensions.is(
  (select count(*)::integer from public.organizations),
  0,
  'platform administrator cannot see customer organizations without membership'
);
reset role;

select extensions.is(
  (select status from public.organization_memberships
   where organization_id='70000000-0000-4000-8000-000000000001'
     and user_id='60000000-0000-4000-8000-000000000015'),
  'invited',
  'failed acceptance did not change the target invitation'
);

-- Only the invitee may activate its own invitation; acceptance is single-use.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000015',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000015","role":"authenticated","is_anonymous":false}',true);
select extensions.lives_ok($$select public.accept_organization_invitation('70000000-0000-4000-8000-000000000001')$$,'invitee can accept its own invitation');
select extensions.is(private.has_org_role('70000000-0000-4000-8000-000000000001',array['admin']::text[]),true,'accepted admin invitation grants only the assigned active role');
select extensions.throws_ok($$select public.accept_organization_invitation('70000000-0000-4000-8000-000000000001')$$,'P0002','No pending invitation exists for this account.','accepted invitation cannot be replayed');
reset role;

-- Removal hierarchy in tenant B.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000013')$$,'42501','Insufficient organization permissions.','member cannot remove another member');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000010',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000010","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000012')$$,'42501','Insufficient organization permissions.','manager cannot remove another manager');
select extensions.throws_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000014')$$,'42501','Insufficient organization permissions.','manager cannot remove an admin');
select extensions.lives_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000013')$$,'manager can remove a member');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000009',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000009","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000014')$$,'42501','Insufficient organization permissions.','admin cannot remove another admin');
select extensions.lives_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000012')$$,'admin can remove a manager');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000008',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000008","role":"authenticated","is_anonymous":false}',true);
select extensions.lives_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000014')$$,'owner can remove an admin');
select extensions.throws_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000008')$$,'42501','Organization ownership cannot be removed by this operation.','owner cannot remove itself without ownership transfer');
reset role;

-- Active non-owners, suspended users and invitees can leave their own tenant.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":false}',true);
select extensions.lives_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000011')$$,'member can leave its own organization');
select extensions.is(private.has_org_role('70000000-0000-4000-8000-000000000002',null),false,'member loses tenant access immediately after leaving');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000005',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000005","role":"authenticated","is_anonymous":false}',true);
select extensions.throws_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000004')$$,'42501','Insufficient organization permissions.','suspended manager cannot remove an active member');
select extensions.lives_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000005')$$,'suspended user can remove its own membership');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000006',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000006","role":"authenticated","is_anonymous":false}',true);
select extensions.lives_ok($$select public.remove_organization_member('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000006')$$,'pending invitee can decline its own invitation');
reset role;

-- RLS visibility matrix in tenant A.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select extensions.is((select count(*)::integer from public.organization_memberships where organization_id='70000000-0000-4000-8000-000000000001'),10,'owner can see all memberships in its tenant');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select extensions.is((select count(*)::integer from public.organization_memberships where organization_id='70000000-0000-4000-8000-000000000001'),10,'admin can see all memberships in its tenant');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":false}',true);
select extensions.is((select count(*)::integer from public.organization_memberships where organization_id='70000000-0000-4000-8000-000000000001'),10,'manager can see all memberships in its tenant');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000004","role":"authenticated","is_anonymous":false}',true);
select extensions.is((select count(*)::integer from public.organization_memberships),1,'member can see only its own membership');
select extensions.is((select count(*)::integer from public.organizations),1,'member cannot see another tenant');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000016',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000016","role":"authenticated","is_anonymous":false}',true);
select extensions.is((select count(*)::integer from public.organizations),1,'pending invitee can see only its invited organization');
select extensions.is((select count(*)::integer from public.organization_memberships),1,'pending invitee can see only its own invitation');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000005',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000005","role":"authenticated","is_anonymous":false}',true);
select extensions.is((select count(*)::integer from public.organizations),0,'suspended user cannot see the organization');
select extensions.is((select count(*)::integer from public.organization_memberships),0,'suspended user cannot access memberships after self-removal');
reset role;

-- Authorization helper returns only the caller's actual role.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select extensions.is(private.has_org_role('70000000-0000-4000-8000-000000000001',array['owner']::text[]),true,'owner helper check returns true for owner');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select extensions.is(private.has_org_role('70000000-0000-4000-8000-000000000001',array['admin']::text[]),true,'admin helper check returns true for admin');
select extensions.is(private.has_org_role('70000000-0000-4000-8000-000000000001',array['owner']::text[]),false,'admin cannot be mistaken for owner');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":false}',true);
select extensions.is(private.has_org_role('70000000-0000-4000-8000-000000000001',array['manager']::text[]),true,'manager helper check returns true for manager');
select extensions.is(private.has_org_role('70000000-0000-4000-8000-000000000001',array['admin']::text[]),false,'manager cannot be mistaken for admin');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000004","role":"authenticated","is_anonymous":false}',true);
select extensions.is(private.has_org_role('70000000-0000-4000-8000-000000000001',array['member']::text[]),true,'member helper check returns true for member');
reset role;

-- Update privilege is scoped by column grants and owner/admin RLS policies.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
with changed as (
  update public.organizations set name='Role Matrix A owner update'
  where id='70000000-0000-4000-8000-000000000001' returning id
)
insert into tenant_role_update_counts select 'owner',count(*)::integer from changed;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
with changed as (
  update public.organizations set name='Role Matrix A admin update'
  where id='70000000-0000-4000-8000-000000000001' returning id
)
insert into tenant_role_update_counts select 'admin',count(*)::integer from changed;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":false}',true);
with changed as (
  update public.organizations set name='Unauthorized manager update'
  where id='70000000-0000-4000-8000-000000000001' returning id
)
insert into tenant_role_update_counts select 'manager',count(*)::integer from changed;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000004","role":"authenticated","is_anonymous":false}',true);
with changed as (
  update public.organizations set name='Unauthorized member update'
  where id='70000000-0000-4000-8000-000000000001' returning id
)
insert into tenant_role_update_counts select 'member',count(*)::integer from changed;
reset role;

select extensions.is((select rows_affected from tenant_role_update_counts where actor_name='owner'),1,'owner can update organization settings');
select extensions.is((select rows_affected from tenant_role_update_counts where actor_name='admin'),1,'admin can update organization settings');
select extensions.is((select rows_affected from tenant_role_update_counts where actor_name='manager'),0,'manager cannot update organization settings');
select extensions.is((select rows_affected from tenant_role_update_counts where actor_name='member'),0,'member cannot update organization settings');

-- Composite tenant foreign keys prevent a row in tenant A from linking
-- to a parent record owned by tenant B.
create table private.kael_test_tenant_records (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id),
  unique (organization_id, id)
);

create table private.kael_test_tenant_links (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id),
  record_id uuid not null,
  constraint kael_test_tenant_link_org_record_fkey
    foreign key (organization_id, record_id)
    references private.kael_test_tenant_records (organization_id, id)
);

insert into private.kael_test_tenant_records (id, organization_id)
values
  ('80000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001'),
  ('80000000-0000-4000-8000-000000000002','70000000-0000-4000-8000-000000000002');

select extensions.lives_ok(
  $$insert into private.kael_test_tenant_links
      (id, organization_id, record_id)
    values (
      '81000000-0000-4000-8000-000000000001',
      '70000000-0000-4000-8000-000000000001',
      '80000000-0000-4000-8000-000000000001'
    )$$,
  'composite tenant FK accepts a relationship within the same tenant'
);

select extensions.throws_ok(
  $$insert into private.kael_test_tenant_links
      (id, organization_id, record_id)
    values (
      '81000000-0000-4000-8000-000000000002',
      '70000000-0000-4000-8000-000000000001',
      '80000000-0000-4000-8000-000000000002'
    )$$,
  '23503',
  'insert or update on table "kael_test_tenant_links" violates foreign key constraint "kael_test_tenant_link_org_record_fkey"',
  'composite tenant FK rejects cross-tenant references'
);

-- Regression guard: privileged tenant RPCs must lock membership rows.
select extensions.ok(
  position('for update' in lower(pg_get_functiondef('public.invite_organization_member(uuid,uuid,text)'::regprocedure))) > 0,
  'invitation RPC contains a membership row lock'
);
select extensions.ok(
  position('for update' in lower(pg_get_functiondef('public.remove_organization_member(uuid,uuid)'::regprocedure))) > 0,
  'removal RPC contains membership row locks'
);
select extensions.ok(
  position('order by membership.user_id' in lower(pg_get_functiondef('public.remove_organization_member(uuid,uuid)'::regprocedure))) > 0,
  'removal RPC locks actor and target memberships in deterministic order'
);

select * from extensions.finish();
rollback;
