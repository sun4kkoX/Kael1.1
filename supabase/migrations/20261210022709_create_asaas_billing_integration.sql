-- Private checkout sessions and webhook idempotency ledger for Asaas.
-- These tables are server-managed and are never exposed to client roles.

create table private.asaas_checkout_sessions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references auth.users(id) on delete restrict,
  plan_key text not null references private.kael_plan_catalog(plan_key) on update restrict,
  asaas_checkout_id text unique,
  asaas_checkout_link text,
  asaas_subscription_id text unique,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'past_due', 'canceled', 'expired', 'failed')),
  paid_at timestamptz,
  last_event_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint asaas_checkout_session_id_valid
    check (asaas_checkout_id is null or char_length(asaas_checkout_id) between 1 and 200),
  constraint asaas_subscription_id_valid
    check (asaas_subscription_id is null or char_length(asaas_subscription_id) between 1 and 200),
  constraint asaas_checkout_link_https
    check (asaas_checkout_link is null or asaas_checkout_link ~ '^https://')
);

create index asaas_checkout_sessions_account_created_idx
  on private.asaas_checkout_sessions(account_id, created_at desc);

create table private.asaas_webhook_events (
  event_id text primary key
    check (char_length(event_id) between 1 and 255),
  event_type text not null
    check (char_length(event_type) between 1 and 100),
  session_id uuid references private.asaas_checkout_sessions(id) on delete set null,
  event_created_at timestamptz,
  received_at timestamptz not null default clock_timestamp(),
  processed_at timestamptz not null default clock_timestamp()
);

alter table private.asaas_checkout_sessions enable row level security;
alter table private.asaas_webhook_events enable row level security;

revoke all on table private.asaas_checkout_sessions
  from public, anon, authenticated, service_role;
revoke all on table private.asaas_webhook_events
  from public, anon, authenticated, service_role;

comment on table private.asaas_checkout_sessions is
  'Private mapping between a verified KAEL account, its selected plan and an Asaas-hosted recurring checkout.';
comment on table private.asaas_webhook_events is
  'Minimal idempotency ledger for Asaas webhook event IDs; payment payloads and customer personal data are not stored.';

create or replace function public.create_kael_asaas_checkout_session(
  p_account_id uuid,
  p_plan_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_session_id uuid;
begin
  if p_account_id is null
     or p_plan_key is null
     or p_plan_key not in ('essential', 'professional', 'enterprise') then
    raise exception using errcode = '22023',
      message = 'Invalid KAEL checkout request.';
  end if;

  if not exists (
    select 1 from auth.users as account
    where account.id = p_account_id
      and coalesce(account.is_anonymous, false) = false
  ) then
    raise exception using errcode = 'P0002',
      message = 'KAEL account not found.';
  end if;

  if not exists (
    select 1 from private.kael_plan_catalog as plan
    where plan.plan_key = p_plan_key
      and plan.is_active
  ) then
    raise exception using errcode = '22023',
      message = 'KAEL plan is unavailable.';
  end if;

  if exists (
    select 1
    from private.account_plan_entitlements as entitlement
    where entitlement.account_id = p_account_id
      and entitlement.subscription_status in ('active', 'trialing')
      and (
        entitlement.period_starts_at is null
        or entitlement.period_starts_at <= clock_timestamp()
      )
      and (
        entitlement.period_ends_at is null
        or entitlement.period_ends_at > clock_timestamp()
      )
  ) then
    raise exception using errcode = 'P0001',
      message = 'KAEL_PLAN_ALREADY_ACTIVE';
  end if;

  insert into private.asaas_checkout_sessions (account_id, plan_key)
  values (p_account_id, p_plan_key)
  returning id into v_session_id;

  return v_session_id;
end;
$function$;

revoke all on function public.create_kael_asaas_checkout_session(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_kael_asaas_checkout_session(uuid, text)
  to service_role;

create or replace function public.attach_kael_asaas_checkout(
  p_session_id uuid,
  p_asaas_checkout_id text,
  p_checkout_link text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_session_id is null
     or p_asaas_checkout_id is null
     or char_length(p_asaas_checkout_id) not between 1 and 200
     or p_checkout_link is null
     or p_checkout_link !~ '^https://' then
    raise exception using errcode = '22023',
      message = 'Invalid Asaas checkout response.';
  end if;

  update private.asaas_checkout_sessions
  set asaas_checkout_id = p_asaas_checkout_id,
      asaas_checkout_link = p_checkout_link,
      updated_at = clock_timestamp()
  where id = p_session_id
    and status = 'pending';

  if not found then
    raise exception using errcode = 'P0002',
      message = 'KAEL checkout session not found or no longer pending.';
  end if;
end;
$function$;

revoke all on function public.attach_kael_asaas_checkout(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.attach_kael_asaas_checkout(uuid, text, text)
  to service_role;

create or replace function public.fail_kael_asaas_checkout(
  p_session_id uuid
)
returns void
language sql
security definer
set search_path = ''
as $function$
  update private.asaas_checkout_sessions
  set status = 'failed',
      updated_at = clock_timestamp()
  where id = p_session_id
    and status = 'pending'
    and asaas_checkout_id is null;
$function$;

revoke all on function public.fail_kael_asaas_checkout(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.fail_kael_asaas_checkout(uuid)
  to service_role;
