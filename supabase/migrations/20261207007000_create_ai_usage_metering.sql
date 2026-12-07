-- KAEL AI usage ledger: atomic quota reservations and audited finalization.
-- All writes are performed by the trusted backend using the server-only
-- Supabase secret key. Customer JWTs are verified by FastAPI before RPC calls.

create table private.kael_ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references auth.users(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  request_id uuid not null,
  operation_key text not null
    check (operation_key in ('spreadsheet_plan')),
  request_fingerprint text not null
    check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  billing_period_starts_at timestamptz not null,
  billing_period_ends_at timestamptz not null,
  operation_limit_snapshot integer not null check (operation_limit_snapshot > 0),
  status text not null default 'reserved'
    check (status in ('reserved', 'committed', 'refunded')),
  refund_reason text
    check (refund_reason is null or refund_reason in (
      'provider_error',
      'provider_timeout',
      'provider_rate_limited',
      'provider_circuit_open',
      'invalid_output',
      'grounding_rejected',
      'request_cancelled',
      'internal_error',
      'reservation_expired'
    )),
  reserved_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '5 minutes'),
  finalized_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  constraint kael_ai_usage_period_valid
    check (billing_period_ends_at > billing_period_starts_at),
  constraint kael_ai_usage_finalization_valid
    check (
      (status = 'reserved' and finalized_at is null and refund_reason is null)
      or
      (status = 'committed' and finalized_at is not null and refund_reason is null)
      or
      (status = 'refunded' and finalized_at is not null and refund_reason is not null)
    ),
  constraint kael_ai_usage_idempotency_unique
    unique (account_id, request_id)
);

create index kael_ai_usage_quota_count_idx
  on private.kael_ai_usage_events (
    account_id,
    billing_period_starts_at,
    billing_period_ends_at,
    status
  );

create index kael_ai_usage_orphan_expiry_idx
  on private.kael_ai_usage_events (expires_at, id)
  where status = 'reserved';

create table private.kael_ai_usage_attempts (
  usage_event_id uuid not null
    references private.kael_ai_usage_events(id) on delete cascade,
  attempt_number smallint not null check (attempt_number between 1 and 2),
  provider_key text not null
    check (provider_key ~ '^[a-z0-9_-]{2,48}$'),
  model_key text not null
    check (char_length(model_key) between 1 and 128),
  status text not null default 'started'
    check (status in ('started', 'succeeded', 'failed')),
  failure_reason text
    check (failure_reason is null or failure_reason in (
      'provider_error',
      'provider_timeout',
      'provider_rate_limited',
      'provider_circuit_open',
      'invalid_output',
      'grounding_rejected',
      'request_cancelled',
      'reservation_expired',
      'internal_error'
    )),
  http_status integer check (http_status is null or http_status between 100 and 599),
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  primary key (usage_event_id, attempt_number),
  constraint kael_ai_usage_attempt_finalization_valid
    check (
      (status = 'started' and finished_at is null and failure_reason is null)
      or
      (status = 'succeeded' and finished_at is not null and failure_reason is null)
      or
      (status = 'failed' and finished_at is not null and failure_reason is not null)
    )
);

alter table private.kael_ai_usage_events enable row level security;
alter table private.kael_ai_usage_attempts enable row level security;

revoke all on table private.kael_ai_usage_events
  from public, anon, authenticated, service_role;
revoke all on table private.kael_ai_usage_attempts
  from public, anon, authenticated, service_role;

comment on table private.kael_ai_usage_events is
  'One idempotent reservation per account/request_id. Reserved and committed rows consume one operation from the snapshotted subscription cycle; refunded rows do not.';
comment on table private.kael_ai_usage_attempts is
  'Audited provider attempts per logical AI request. One reservation permits at most two provider attempts total, without reserving a second quota unit.';
comment on column private.kael_ai_usage_events.expires_at is
  'Orphan reservation deadline. Default 5 minutes; the database scheduler refunds expired reservations every minute.';
comment on column private.kael_ai_usage_events.request_fingerprint is
  'SHA-256 hex fingerprint of the canonical request payload. Reusing request_id with different input is rejected.';

create or replace function public.reserve_kael_ai_usage(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_request_id uuid,
  p_operation_key text,
  p_request_fingerprint text
)
returns table (
  event_id uuid,
  usage_status text,
  is_new boolean,
  used_operations integer,
  operation_limit integer,
  period_starts_at timestamptz,
  period_ends_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_account_id uuid;
  v_plan_key text;
  v_limit integer;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_event private.kael_ai_usage_events%rowtype;
  v_used integer;
  v_now timestamptz := clock_timestamp();
begin
  if p_organization_id is null
     or p_actor_user_id is null
     or p_request_id is null
     or p_operation_key is distinct from 'spreadsheet_plan'
     or p_request_fingerprint is null
     or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_USAGE_INPUT_INVALID';
  end if;

  if not exists (
    select 1
    from auth.users as actor
    where actor.id = p_actor_user_id
      and coalesce(actor.is_anonymous, false) = false
  ) then
    raise exception using errcode = '42501',
      message = 'KAEL_AI_USAGE_ACTOR_INVALID';
  end if;

  -- Derive the billing account from the organization record. Never accept
  -- account_id from the request or trust user-editable metadata.
  select organization.created_by
    into v_account_id
  from public.organizations as organization
  join public.organization_memberships as membership
    on membership.organization_id = organization.id
   and membership.user_id = p_actor_user_id
   and membership.status = 'active'
  where organization.id = p_organization_id
  for share of membership;

  if not found or v_account_id is null then
    raise exception using errcode = '42501',
      message = 'KAEL_AI_ORGANIZATION_ACCESS_DENIED';
  end if;

  -- Fast idempotency path. The row is checked again after the entitlement
  -- lock below to serialize two simultaneous first-time requests with the
  -- same key.
  select usage_event.*
    into v_event
  from private.kael_ai_usage_events as usage_event
  where usage_event.account_id = v_account_id
    and usage_event.request_id = p_request_id
  for update;

  if found then
    if v_event.organization_id <> p_organization_id
       or v_event.actor_user_id <> p_actor_user_id
       or v_event.operation_key <> p_operation_key
       or v_event.request_fingerprint <> p_request_fingerprint then
      raise exception using errcode = 'P0001',
        message = 'KAEL_AI_IDEMPOTENCY_CONFLICT';
    end if;

    select count(*)::integer
      into v_used
    from private.kael_ai_usage_events as usage_event
    where usage_event.account_id = v_account_id
      and usage_event.billing_period_starts_at = v_event.billing_period_starts_at
      and usage_event.billing_period_ends_at = v_event.billing_period_ends_at
      and usage_event.status in ('reserved', 'committed');

    return query
      select v_event.id,
             v_event.status,
             false,
             v_used,
             v_event.operation_limit_snapshot,
             v_event.billing_period_starts_at,
             v_event.billing_period_ends_at;
    return;
  end if;

  -- This row lock serializes quota allocation across every organization
  -- billed to the same account. Reservations count before provider work.
  select entitlement.plan_key,
         entitlement.period_starts_at,
         entitlement.period_ends_at,
         plan.monthly_ai_operations
    into v_plan_key, v_period_start, v_period_end, v_limit
  from private.account_plan_entitlements as entitlement
  join private.kael_plan_catalog as plan
    on plan.plan_key = entitlement.plan_key
  where entitlement.account_id = v_account_id
    and entitlement.subscription_status in ('active', 'trialing')
    and plan.is_active
    and entitlement.period_starts_at is not null
    and entitlement.period_ends_at is not null
    and entitlement.period_starts_at <= v_now
    and entitlement.period_ends_at > v_now
  for update of entitlement;

  if not found then
    raise exception using errcode = 'P0001',
      message = 'KAEL_ACTIVE_PLAN_REQUIRED';
  end if;

  -- Recheck after taking the account lock: a concurrent request using the
  -- same request_id may have inserted the reservation while this call waited.
  select usage_event.*
    into v_event
  from private.kael_ai_usage_events as usage_event
  where usage_event.account_id = v_account_id
    and usage_event.request_id = p_request_id
  for update;

  if found then
    if v_event.organization_id <> p_organization_id
       or v_event.actor_user_id <> p_actor_user_id
       or v_event.operation_key <> p_operation_key
       or v_event.request_fingerprint <> p_request_fingerprint then
      raise exception using errcode = 'P0001',
        message = 'KAEL_AI_IDEMPOTENCY_CONFLICT';
    end if;

    select count(*)::integer
      into v_used
    from private.kael_ai_usage_events as usage_event
    where usage_event.account_id = v_account_id
      and usage_event.billing_period_starts_at = v_event.billing_period_starts_at
      and usage_event.billing_period_ends_at = v_event.billing_period_ends_at
      and usage_event.status in ('reserved', 'committed');

    return query
      select v_event.id,
             v_event.status,
             false,
             v_used,
             v_event.operation_limit_snapshot,
             v_event.billing_period_starts_at,
             v_event.billing_period_ends_at;
    return;
  end if;

  select count(*)::integer
    into v_used
  from private.kael_ai_usage_events as usage_event
  where usage_event.account_id = v_account_id
    and usage_event.billing_period_starts_at = v_period_start
    and usage_event.billing_period_ends_at = v_period_end
    and usage_event.status in ('reserved', 'committed');

  if v_used >= v_limit then
    raise exception using errcode = 'P0001',
      message = 'KAEL_AI_QUOTA_REACHED';
  end if;

  insert into private.kael_ai_usage_events (
    account_id,
    organization_id,
    actor_user_id,
    request_id,
    operation_key,
    request_fingerprint,
    billing_period_starts_at,
    billing_period_ends_at,
    operation_limit_snapshot,
    status,
    reserved_at,
    expires_at
  )
  values (
    v_account_id,
    p_organization_id,
    p_actor_user_id,
    p_request_id,
    p_operation_key,
    p_request_fingerprint,
    v_period_start,
    v_period_end,
    v_limit,
    'reserved',
    v_now,
    v_now + interval '5 minutes'
  )
  returning * into v_event;

  return query
    select v_event.id,
           v_event.status,
           true,
           v_used + 1,
           v_limit,
           v_period_start,
           v_period_end;
end;
$function$;

create or replace function public.start_kael_ai_usage_attempt(
  p_event_id uuid,
  p_actor_user_id uuid,
  p_provider_key text,
  p_model_key text
)
returns smallint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event private.kael_ai_usage_events%rowtype;
  v_next_attempt integer;
  v_last_status text;
  v_now timestamptz := clock_timestamp();
begin
  if p_event_id is null
     or p_actor_user_id is null
     or p_provider_key is null
     or p_provider_key !~ '^[a-z0-9_-]{2,48}$'
     or p_model_key is null
     or char_length(p_model_key) not between 1 and 128 then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_ATTEMPT_INPUT_INVALID';
  end if;

  select usage_event.*
    into v_event
  from private.kael_ai_usage_events as usage_event
  where usage_event.id = p_event_id
    and usage_event.actor_user_id = p_actor_user_id
  for update;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'KAEL_AI_USAGE_EVENT_NOT_FOUND';
  end if;

  if v_event.status <> 'reserved' or v_event.expires_at <= v_now then
    raise exception using errcode = 'P0001',
      message = 'KAEL_AI_RESERVATION_NOT_ACTIVE';
  end if;

  select coalesce(max(attempt.attempt_number), 0)::integer,
         (array_agg(attempt.status order by attempt.attempt_number desc))[1]
    into v_next_attempt, v_last_status
  from private.kael_ai_usage_attempts as attempt
  where attempt.usage_event_id = p_event_id;

  if v_last_status = 'started' then
    raise exception using errcode = 'P0001',
      message = 'KAEL_AI_ATTEMPT_IN_PROGRESS';
  end if;

  v_next_attempt := v_next_attempt + 1;

  if v_next_attempt > 2 then
    raise exception using errcode = 'P0001',
      message = 'KAEL_AI_ATTEMPT_LIMIT_REACHED';
  end if;

  insert into private.kael_ai_usage_attempts (
    usage_event_id,
    attempt_number,
    provider_key,
    model_key,
    status
  )
  values (
    p_event_id,
    v_next_attempt,
    p_provider_key,
    p_model_key,
    'started'
  );

  return v_next_attempt::smallint;
end;
$function$;

create or replace function public.finish_kael_ai_usage_attempt(
  p_event_id uuid,
  p_actor_user_id uuid,
  p_attempt_number smallint,
  p_succeeded boolean,
  p_failure_reason text default null,
  p_http_status integer default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event private.kael_ai_usage_events%rowtype;
  v_attempt private.kael_ai_usage_attempts%rowtype;
  v_status text;
begin
  if p_event_id is null
     or p_actor_user_id is null
     or p_attempt_number is null
     or p_attempt_number not between 1 and 2
     or p_succeeded is null then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_ATTEMPT_INPUT_INVALID';
  end if;

  select usage_event.*
    into v_event
  from private.kael_ai_usage_events as usage_event
  where usage_event.id = p_event_id
    and usage_event.actor_user_id = p_actor_user_id
  for update;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'KAEL_AI_USAGE_EVENT_NOT_FOUND';
  end if;

  select attempt.*
    into v_attempt
  from private.kael_ai_usage_attempts as attempt
  where attempt.usage_event_id = p_event_id
    and attempt.attempt_number = p_attempt_number
  for update;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'KAEL_AI_ATTEMPT_NOT_FOUND';
  end if;

  v_status := case when p_succeeded then 'succeeded' else 'failed' end;

  if v_attempt.status <> 'started' then
    if v_attempt.status = v_status
       and v_attempt.failure_reason is not distinct from p_failure_reason
       and v_attempt.http_status is not distinct from p_http_status then
      return v_attempt.status;
    end if;

    raise exception using errcode = 'P0001',
      message = 'KAEL_AI_ATTEMPT_ALREADY_FINALIZED';
  end if;

  if p_succeeded and p_failure_reason is not null then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_ATTEMPT_SUCCESS_CANNOT_HAVE_FAILURE_REASON';
  end if;

  if not p_succeeded and (
       p_failure_reason is null
       or p_failure_reason not in (
         'provider_error',
         'provider_timeout',
         'provider_rate_limited',
         'provider_circuit_open',
         'invalid_output',
         'grounding_rejected',
         'request_cancelled',
         'internal_error'
       )
     ) then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_ATTEMPT_FAILURE_REASON_INVALID';
  end if;

  if p_http_status is not null and p_http_status not between 100 and 599 then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_HTTP_STATUS_INVALID';
  end if;

  update private.kael_ai_usage_attempts as attempt
  set status = v_status,
      failure_reason = case when p_succeeded then null else p_failure_reason end,
      http_status = p_http_status,
      finished_at = clock_timestamp()
  where attempt.usage_event_id = p_event_id
    and attempt.attempt_number = p_attempt_number;

  return v_status;
end;
$function$;

create or replace function public.commit_kael_ai_usage(
  p_event_id uuid,
  p_actor_user_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event private.kael_ai_usage_events%rowtype;
begin
  if p_event_id is null or p_actor_user_id is null then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_USAGE_INPUT_INVALID';
  end if;

  select usage_event.*
    into v_event
  from private.kael_ai_usage_events as usage_event
  where usage_event.id = p_event_id
    and usage_event.actor_user_id = p_actor_user_id
  for update;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'KAEL_AI_USAGE_EVENT_NOT_FOUND';
  end if;

  if v_event.status = 'committed' then
    return 'committed';
  end if;

  if v_event.status = 'refunded' then
    return 'refunded';
  end if;

  if v_event.expires_at <= clock_timestamp() then
    update private.kael_ai_usage_events
    set status = 'refunded',
        refund_reason = 'reservation_expired',
        finalized_at = clock_timestamp()
    where id = p_event_id;
    return 'refunded';
  end if;

  if not exists (
    select 1
    from private.kael_ai_usage_attempts as attempt
    where attempt.usage_event_id = p_event_id
      and attempt.status = 'succeeded'
  ) then
    raise exception using errcode = 'P0001',
      message = 'KAEL_AI_SUCCESSFUL_ATTEMPT_REQUIRED';
  end if;

  update private.kael_ai_usage_events
  set status = 'committed',
      finalized_at = clock_timestamp()
  where id = p_event_id;

  return 'committed';
end;
$function$;

create or replace function public.refund_kael_ai_usage(
  p_event_id uuid,
  p_actor_user_id uuid,
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event private.kael_ai_usage_events%rowtype;
begin
  if p_event_id is null
     or p_actor_user_id is null
     or p_reason is null
     or p_reason not in (
       'provider_error',
       'provider_timeout',
       'provider_rate_limited',
       'provider_circuit_open',
       'invalid_output',
       'grounding_rejected',
       'request_cancelled',
       'internal_error',
       'reservation_expired'
     ) then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_REFUND_INPUT_INVALID';
  end if;

  select usage_event.*
    into v_event
  from private.kael_ai_usage_events as usage_event
  where usage_event.id = p_event_id
    and usage_event.actor_user_id = p_actor_user_id
  for update;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'KAEL_AI_USAGE_EVENT_NOT_FOUND';
  end if;

  if v_event.status = 'refunded' then
    return 'refunded';
  end if;

  if v_event.status = 'committed' then
    raise exception using errcode = 'P0001',
      message = 'KAEL_AI_COMMITTED_USAGE_CANNOT_BE_REFUNDED';
  end if;

  update private.kael_ai_usage_events
  set status = 'refunded',
      refund_reason = p_reason,
      finalized_at = clock_timestamp()
  where id = p_event_id;

  return 'refunded';
end;
$function$;

create or replace function private.refund_expired_kael_ai_reservations(
  p_batch_size integer default 500
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_refunded integer;
begin
  if p_batch_size is null or p_batch_size not between 1 and 1000 then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_CLEANUP_BATCH_INVALID';
  end if;

  with expired as (
    select usage_event.id
    from private.kael_ai_usage_events as usage_event
    where usage_event.status = 'reserved'
      and usage_event.expires_at <= clock_timestamp()
    order by usage_event.expires_at, usage_event.id
    limit p_batch_size
    for update skip locked
  ),
  refunded as (
    update private.kael_ai_usage_events as usage_event
    set status = 'refunded',
        refund_reason = 'reservation_expired',
        finalized_at = clock_timestamp()
    from expired
    where usage_event.id = expired.id
    returning usage_event.id
  ),
  finalized_attempts as (
    update private.kael_ai_usage_attempts as attempt
    set status = 'failed',
        failure_reason = 'reservation_expired',
        finished_at = clock_timestamp()
    from refunded
    where attempt.usage_event_id = refunded.id
      and attempt.status = 'started'
    returning attempt.usage_event_id
  )
  select count(*)::integer
    into v_refunded
  from refunded;

  return v_refunded;
end;
$function$;

revoke all on function public.reserve_kael_ai_usage(uuid, uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.start_kael_ai_usage_attempt(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.finish_kael_ai_usage_attempt(uuid, uuid, smallint, boolean, text, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.commit_kael_ai_usage(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.refund_kael_ai_usage(uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function private.refund_expired_kael_ai_reservations(integer)
  from public, anon, authenticated, service_role;

grant execute on function public.reserve_kael_ai_usage(uuid, uuid, uuid, text, text)
  to service_role;
grant execute on function public.start_kael_ai_usage_attempt(uuid, uuid, text, text)
  to service_role;
grant execute on function public.finish_kael_ai_usage_attempt(uuid, uuid, smallint, boolean, text, integer)
  to service_role;
grant execute on function public.commit_kael_ai_usage(uuid, uuid)
  to service_role;
grant execute on function public.refund_kael_ai_usage(uuid, uuid, text)
  to service_role;

-- Orphan leases expire after five minutes. Cron runs once per minute and
-- uses SKIP LOCKED so overlapping cleanup executions cannot double-refund.
create extension if not exists pg_cron with schema pg_catalog;

do $schedule$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid
    from cron.job
    where jobname = 'kael-ai-reservation-cleanup'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'kael-ai-reservation-cleanup',
    '* * * * *',
    'select private.refund_expired_kael_ai_reservations(500);'
  );
end;
$schedule$;

comment on function public.reserve_kael_ai_usage(uuid, uuid, uuid, text, text) is
  'Trusted-backend-only atomic AI quota reservation. Derives account from organization ownership, locks the entitlement, enforces the current purchase-anchored cycle, and returns existing rows for idempotent request_id retries.';
comment on function public.start_kael_ai_usage_attempt(uuid, uuid, text, text) is
  'Starts one audited provider attempt on an existing reservation. A reservation allows at most two provider attempts total and does not reserve a second quota unit.';
comment on function public.finish_kael_ai_usage_attempt(uuid, uuid, smallint, boolean, text, integer) is
  'Finalizes an audited provider attempt as succeeded or failed with a controlled reason and optional HTTP status.';
comment on function public.commit_kael_ai_usage(uuid, uuid) is
  'Commits a reservation only after a successful provider attempt. Idempotent for committed rows.';
comment on function public.refund_kael_ai_usage(uuid, uuid, text) is
  'Refunds an active reservation with an enumerated audit reason. Committed usage cannot be refunded by this operation.';
comment on function private.refund_expired_kael_ai_reservations(integer) is
  'Cron-only orphan reservation cleanup. Uses FOR UPDATE SKIP LOCKED and refunds expired reservations exactly once.';
