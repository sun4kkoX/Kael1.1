-- KAEL subscription billing-cycle boundaries.
-- Active/trial plans must carry an explicit period supplied by the trusted
-- subscription lifecycle integration. No calendar-month assumption is made.

alter table private.account_plan_entitlements
  add constraint account_plan_entitlements_active_period_required
  check (
    subscription_status not in ('active', 'trialing')
    or (
      period_starts_at is not null
      and period_ends_at is not null
      and period_ends_at > period_starts_at
    )
  );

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

  if p_status = 'trialing' and p_period_end is null then
    raise exception using errcode = '22023',
      message = 'KAEL_TRIAL_END_REQUIRED';
  end if;

  if p_status in ('active', 'trialing')
     and (p_period_start is null or p_period_end is null) then
    raise exception using errcode = '22023',
      message = 'KAEL_BILLING_PERIOD_REQUIRED';
  end if;

  if p_period_start is not null
     and p_period_end is not null
     and p_period_end <= p_period_start then
    raise exception using errcode = '22023',
      message = 'KAEL_BILLING_PERIOD_INVALID';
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

comment on constraint account_plan_entitlements_active_period_required
  on private.account_plan_entitlements is
  'An active or trial entitlement must have explicit, non-empty subscription billing-period boundaries.';

comment on column private.account_plan_entitlements.period_starts_at is
  'Start of the current subscription billing cycle, supplied by the trusted subscription lifecycle integration.';
comment on column private.account_plan_entitlements.period_ends_at is
  'Exclusive end of the current subscription billing cycle; the next cycle starts at this provider-confirmed boundary.';
