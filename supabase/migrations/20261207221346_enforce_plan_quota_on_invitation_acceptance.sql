-- Revalidate subscription and seat capacity when an invited user accepts.
-- A pending invitation reserves a seat, but that reservation must not bypass
-- a later cancellation, expiry, or downgrade of the account plan.

create or replace function public.accept_organization_invitation(
  p_organization_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_account_id uuid;
  v_max_members integer;
  v_current_members integer;
  v_rows integer;
begin
  if v_user_id is null
     or lower(coalesce(auth.jwt() ->> 'is_anonymous', 'false')) = 'true' then
    raise exception using errcode = '42501',
      message = 'Authenticated account required.';
  end if;

  if p_organization_id is null then
    raise exception using errcode = '22023',
      message = 'Organization is required.';
  end if;

  -- Lock only the caller's own pending invitation before acquiring the
  -- organization lock. This prevents concurrent acceptance/removal races.
  perform 1
  from public.organization_memberships as membership
  where membership.organization_id = p_organization_id
    and membership.user_id = v_user_id
    and membership.status = 'invited'
  for update;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'No pending invitation exists for this account.';
  end if;

  -- Serialize acceptance with invitation creation and quota changes.
  select organization.created_by
    into v_account_id
  from public.organizations as organization
  where organization.id = p_organization_id
  for update;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'No pending invitation exists for this account.';
  end if;

  -- Hold a shared entitlement lock while validating the plan and activating
  -- the membership. A concurrent plan downgrade/cancellation must wait.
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

  -- Invitations and suspended memberships reserve seats. If the account was
  -- downgraded below its current reserved-seat count, acceptance is blocked
  -- until the owner reduces the organization to the plan limit.
  select count(*)::integer
    into v_current_members
  from public.organization_memberships as membership
  where membership.organization_id = p_organization_id
    and membership.status in ('active', 'invited', 'suspended');

  if v_current_members > v_max_members then
    raise exception using errcode = 'P0001',
      message = 'KAEL_MEMBER_QUOTA_REACHED';
  end if;

  update public.organization_memberships
  set status = 'active',
      accepted_at = clock_timestamp()
  where organization_id = p_organization_id
    and user_id = v_user_id
    and status = 'invited';

  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception using errcode = 'P0002',
      message = 'No pending invitation exists for this account.';
  end if;
end;
$function$;

revoke all on function public.accept_organization_invitation(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.accept_organization_invitation(uuid)
  to authenticated;

comment on function public.accept_organization_invitation(uuid) is
  'Activates only the caller''s own pending invitation after locking the membership, organization and entitlement. Revalidates active subscription and seat quota to prevent pending invitations bypassing cancellations, expirations or plan downgrades.';
