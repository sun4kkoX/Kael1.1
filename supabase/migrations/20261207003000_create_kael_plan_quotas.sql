-- KAEL pricing catalog and server-enforced tenant quotas.
-- This migration is additive. It is applied only through the reviewed PR.

create table private.kael_plan_catalog (
  plan_key text primary key
    check (plan_key in ('essential', 'professional', 'enterprise')),
  display_name text not null,
  price_brl_cents integer not null check (price_brl_cents > 0),
  max_organizations integer not null check (max_organizations > 0),
  max_members_per_organization integer not null
    check (max_members_per_organization > 0),
  monthly_ai_operations integer not null check (monthly_ai_operations > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into private.kael_plan_catalog (
  plan_key,
  display_name,
  price_brl_cents,
  max_organizations,
  max_members_per_organization,
  monthly_ai_operations
)
values
  ('essential', 'Essencial', 9700, 1, 1, 50),
  ('professional', 'Profissional', 24700, 1, 5, 200),
  ('enterprise', 'Empresarial', 59700, 3, 15, 600)
on conflict (plan_key) do update
set display_name = excluded.display_name,
    price_brl_cents = excluded.price_brl_cents,
    max_organizations = excluded.max_organizations,
    max_members_per_organization = excluded.max_members_per_organization,
    monthly_ai_operations = excluded.monthly_ai_operations,
    is_active = true,
    updated_at = clock_timestamp();

create table private.account_plan_entitlements (
  account_id uuid primary key
    references auth.users(id) on delete restrict,
  plan_key text not null
    references private.kael_plan_catalog(plan_key) on update restrict,
  subscription_status text not null
    check (subscription_status in (
      'active', 'trialing', 'past_due', 'canceled', 'incomplete'
    )),
  period_starts_at timestamptz,
  period_ends_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint account_plan_entitlements_period_valid
    check (
      period_starts_at is null
      or period_ends_at is null
      or period_ends_at > period_starts_at
    )
);

alter table private.kael_plan_catalog enable row level security;
alter table private.account_plan_entitlements enable row level security;

revoke all on table private.kael_plan_catalog
  from public, anon, authenticated, service_role;
revoke all on table private.account_plan_entitlements
  from public, anon, authenticated, service_role;

comment on table private.kael_plan_catalog is
  'KAEL commercial plan catalog. The monthly AI operation limit is catalog metadata until metered AI usage is implemented.';
comment on table private.account_plan_entitlements is
  'Server-managed plan assignment. No direct Data API grants; changed only through a service-role-only RPC.';

create or replace function public.set_kael_account_plan(
  p_account_id uuid,
  p_plan_key text,
  p_status text default 'active',
  p_period_start timestamptz default now(),
  p_period_end timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_account_id is null
     or p_plan_key is null
     or p_plan_key not in ('essential', 'professional', 'enterprise')
     or p_status is null
     or p_status not in ('active', 'trialing', 'past_due', 'canceled', 'incomplete') then
    raise exception using errcode = '22023',
      message = 'Invalid KAEL account plan assignment.';
  end if;

  if p_period_start is not null
     and p_period_end is not null
     and p_period_end <= p_period_start then
    raise exception using errcode = '22023',
      message = 'KAEL subscription period is invalid.';
  end if;

  if p_status = 'trialing' and p_period_end is null then
    raise exception using errcode = '22023',
      message = 'KAEL_TRIAL_END_REQUIRED';
  end if;

  if not exists (
    select 1 from auth.users as account
    where account.id = p_account_id
      and coalesce(account.is_anonymous, false) = false
  ) then
    raise exception using errcode = 'P0002',
      message = 'KAEL account not found.';
  end if;

  insert into private.account_plan_entitlements (
    account_id,
    plan_key,
    subscription_status,
    period_starts_at,
    period_ends_at,
    updated_at
  )
  values (
    p_account_id,
    p_plan_key,
    p_status,
    p_period_start,
    p_period_end,
    clock_timestamp()
  )
  on conflict (account_id) do update
  set plan_key = excluded.plan_key,
      subscription_status = excluded.subscription_status,
      period_starts_at = excluded.period_starts_at,
      period_ends_at = excluded.period_ends_at,
      updated_at = clock_timestamp();
end;
$function$;

revoke all on function public.set_kael_account_plan(uuid, text, text, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.set_kael_account_plan(uuid, text, text, timestamptz, timestamptz)
  to service_role;

create or replace function public.create_kael_organization_for_account(
  p_account_id uuid,
  p_name text,
  p_slug text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_max_organizations integer;
  v_current_organizations integer;
  v_organization_id uuid;
begin
  if p_account_id is null
     or not exists (
       select 1 from auth.users as account
       where account.id = p_account_id
         and coalesce(account.is_anonymous, false) = false
     )
     or char_length(v_name) not between 2 and 120
     or char_length(v_slug) not between 3 and 63
     or v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    raise exception using errcode = '22023',
      message = 'Invalid KAEL organization input.';
  end if;

  -- Serialize organization creation for the same billing account.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_account_id::text, 0)
  );

  select plan.max_organizations
    into v_max_organizations
  from private.account_plan_entitlements as entitlement
  join private.kael_plan_catalog as plan
    on plan.plan_key = entitlement.plan_key
  where entitlement.account_id = p_account_id
    and entitlement.subscription_status in ('active', 'trialing')
    and plan.is_active
    and (
      entitlement.subscription_status <> 'trialing'
      or entitlement.period_ends_at is not null
    )
    and (
      entitlement.period_starts_at is null
      or entitlement.period_starts_at <= clock_timestamp()
    )
    and (
      entitlement.period_ends_at is null
      or entitlement.period_ends_at > clock_timestamp()
    )
  for update of entitlement;

  if not found then
    raise exception using errcode = 'P0001',
      message = 'KAEL_ACTIVE_PLAN_REQUIRED';
  end if;

  select count(*)::integer
    into v_current_organizations
  from public.organizations as organization
  where organization.created_by = p_account_id;

  if v_current_organizations >= v_max_organizations then
    raise exception using errcode = 'P0001',
      message = 'KAEL_ORGANIZATION_QUOTA_REACHED';
  end if;

  insert into public.organizations (name, slug, created_by)
  values (v_name, v_slug, p_account_id)
  returning id into v_organization_id;

  insert into public.organization_memberships (
    organization_id,
    user_id,
    member_role,
    status,
    invited_by,
    accepted_at
  )
  values (
    v_organization_id,
    p_account_id,
    'owner',
    'active',
    p_account_id,
    clock_timestamp()
  );

  return v_organization_id;
end;
$function$;

revoke all on function public.create_kael_organization_for_account(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_kael_organization_for_account(uuid, text, text)
  to service_role;

comment on function public.create_kael_organization_for_account(uuid, text, text) is
  'Trusted-server-only organization creation. Account identity is supplied only by the Auth-verified Next.js route; per-account organization quotas are locked and enforced atomically.';

-- Rebuild the invitation RPC with plan-aware seat enforcement. The org row
-- serializes invitations across managers; pending and suspended memberships
-- consume seats so concurrent invitations cannot oversubscribe a plan.
create or replace function public.invite_organization_member(
  p_organization_id uuid,
  p_user_id uuid,
  p_member_role text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_account_id uuid;
  v_max_members integer;
  v_current_members integer;
begin
  if v_actor_id is null
     or lower(coalesce(auth.jwt() ->> 'is_anonymous', 'false')) = 'true' then
    raise exception using errcode = '42501',
      message = 'Authenticated account required.';
  end if;

  if p_organization_id is null
     or p_user_id is null
     or p_user_id = v_actor_id then
    raise exception using errcode = '22023',
      message = 'Choose another registered user to invite.';
  end if;

  if p_member_role is null
     or p_member_role not in ('admin', 'manager', 'member') then
    raise exception using errcode = '22023',
      message = 'Requested organization role is invalid.';
  end if;

  -- First lock and authorize the caller's own membership. A non-member
  -- cannot acquire a tenant-wide lock merely by guessing an organization ID.
  select membership.member_role
    into v_actor_role
  from public.organization_memberships as membership
  where membership.organization_id = p_organization_id
    and membership.user_id = v_actor_id
    and membership.status = 'active'
  for update;

  if not found then
    raise exception using errcode = '42501',
      message = 'Insufficient organization permissions.';
  end if;

  -- Then serialize seat allocation across authorized invite attempts.
  select organization.created_by
    into v_account_id
  from public.organizations as organization
  where organization.id = p_organization_id
  for update;

  if not found then
    raise exception using errcode = '42501',
      message = 'Insufficient organization permissions.';
  end if;

  if p_member_role = 'admin' and v_actor_role <> 'owner' then
    raise exception using errcode = '42501',
      message = 'Only an organization owner can invite an admin.';
  elsif p_member_role = 'manager'
        and v_actor_role not in ('owner', 'admin') then
    raise exception using errcode = '42501',
      message = 'Only an owner or admin can invite a manager.';
  elsif p_member_role = 'member'
        and v_actor_role not in ('owner', 'admin', 'manager') then
    raise exception using errcode = '42501',
      message = 'Insufficient organization permissions.';
  end if;

  -- Hold a shared lock on the entitlement while checking and writing the
  -- invitation. A concurrent downgrade waits for this transaction to finish.
  select plan.max_members_per_organization
    into v_max_members
  from private.account_plan_entitlements as entitlement
  join private.kael_plan_catalog as plan
    on plan.plan_key = entitlement.plan_key
  where entitlement.account_id = v_account_id
    and entitlement.subscription_status in ('active', 'trialing')
    and plan.is_active
    and (
      entitlement.period_starts_at is null
      or entitlement.period_starts_at <= clock_timestamp()
    )
    and (
      entitlement.period_ends_at is null
      or entitlement.period_ends_at > clock_timestamp()
    )
  for share of entitlement;

  if not found then
    raise exception using errcode = 'P0001',
      message = 'KAEL_ACTIVE_PLAN_REQUIRED';
  end if;

  select count(*)::integer
    into v_current_members
  from public.organization_memberships as membership
  where membership.organization_id = p_organization_id
    and membership.status in ('active', 'invited', 'suspended');

  if v_current_members >= v_max_members then
    raise exception using errcode = 'P0001',
      message = 'KAEL_MEMBER_QUOTA_REACHED';
  end if;

  insert into public.organization_memberships (
    organization_id,
    user_id,
    member_role,
    status,
    invited_by
  )
  values (
    p_organization_id,
    p_user_id,
    p_member_role,
    'invited',
    v_actor_id
  );
end;
$function$;

revoke all on function public.invite_organization_member(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.invite_organization_member(uuid, uuid, text)
  to authenticated;

comment on function public.invite_organization_member(uuid, uuid, text) is
  'Creates pending invitations under the tenant role hierarchy and active plan seat limit. Tenant row lock serializes seat allocation; active, invited, and suspended memberships reserve a seat.';
