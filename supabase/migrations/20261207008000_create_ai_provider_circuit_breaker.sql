-- Persistent provider circuit breaker state for the trusted AI router.
-- The initial policy applies only to the existing Gemini provider. Additional
-- providers must be explicitly configured before fallback can be enabled.

create table private.kael_ai_provider_policy (
  provider_key text primary key
    check (provider_key ~ '^[a-z0-9_-]{2,48}$'),
  failure_threshold integer not null
    check (failure_threshold between 1 and 20),
  cooldown_seconds integer not null
    check (cooldown_seconds between 60 and 900),
  max_attempts smallint not null
    check (max_attempts between 1 and 2),
  enabled boolean not null default true,
  updated_at timestamptz not null default clock_timestamp()
);

create table private.kael_ai_provider_circuit_state (
  provider_key text primary key
    references private.kael_ai_provider_policy(provider_key) on update cascade on delete cascade,
  consecutive_failures integer not null default 0
    check (consecutive_failures >= 0),
  circuit_open_until timestamptz,
  last_failure_at timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);

insert into private.kael_ai_provider_policy (
  provider_key,
  failure_threshold,
  cooldown_seconds,
  max_attempts,
  enabled
)
values ('google_gemini', 5, 180, 2, true)
on conflict (provider_key) do update
set failure_threshold = excluded.failure_threshold,
    cooldown_seconds = excluded.cooldown_seconds,
    max_attempts = excluded.max_attempts,
    enabled = excluded.enabled,
    updated_at = clock_timestamp();

insert into private.kael_ai_provider_circuit_state (provider_key)
values ('google_gemini')
on conflict (provider_key) do nothing;

alter table private.kael_ai_provider_policy enable row level security;
alter table private.kael_ai_provider_circuit_state enable row level security;

revoke all on table private.kael_ai_provider_policy
  from public, anon, authenticated, service_role;
revoke all on table private.kael_ai_provider_circuit_state
  from public, anon, authenticated, service_role;

create or replace function public.get_kael_ai_provider_circuit(
  p_provider_key text
)
returns table (
  provider_key text,
  is_open boolean,
  open_until timestamptz,
  consecutive_failures integer,
  failure_threshold integer,
  cooldown_seconds integer,
  max_attempts smallint,
  enabled boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_provider_key is null
     or p_provider_key !~ '^[a-z0-9_-]{2,48}$' then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_PROVIDER_KEY_INVALID';
  end if;

  return query
  select policy.provider_key,
         coalesce(state.circuit_open_until > clock_timestamp(), false),
         state.circuit_open_until,
         coalesce(state.consecutive_failures, 0),
         policy.failure_threshold,
         policy.cooldown_seconds,
         policy.max_attempts,
         policy.enabled
  from private.kael_ai_provider_policy as policy
  left join private.kael_ai_provider_circuit_state as state
    on state.provider_key = policy.provider_key
  where policy.provider_key = p_provider_key;
end;
$function$;

create or replace function public.record_kael_ai_provider_result(
  p_provider_key text,
  p_succeeded boolean
)
returns table (
  provider_key text,
  is_open boolean,
  open_until timestamptz,
  consecutive_failures integer,
  failure_threshold integer,
  cooldown_seconds integer,
  max_attempts smallint,
  enabled boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_policy private.kael_ai_provider_policy%rowtype;
  v_state private.kael_ai_provider_circuit_state%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if p_provider_key is null
     or p_provider_key !~ '^[a-z0-9_-]{2,48}$'
     or p_succeeded is null then
    raise exception using errcode = '22023',
      message = 'KAEL_AI_PROVIDER_RESULT_INVALID';
  end if;

  select policy.*
    into v_policy
  from private.kael_ai_provider_policy as policy
  where policy.provider_key = p_provider_key
    and policy.enabled;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'KAEL_AI_PROVIDER_NOT_CONFIGURED';
  end if;

  insert into private.kael_ai_provider_circuit_state (
    provider_key,
    consecutive_failures,
    circuit_open_until,
    last_failure_at,
    updated_at
  )
  values (
    p_provider_key,
    case when p_succeeded then 0 else 1 end,
    case
      when p_succeeded or v_policy.failure_threshold > 1 then null
      else v_now + make_interval(secs => v_policy.cooldown_seconds)
    end,
    case when p_succeeded then null else v_now end,
    v_now
  )
  on conflict (provider_key) do update
  set consecutive_failures = case
        when p_succeeded then 0
        else private.kael_ai_provider_circuit_state.consecutive_failures + 1
      end,
      circuit_open_until = case
        when p_succeeded then null
        when private.kael_ai_provider_circuit_state.consecutive_failures + 1
             >= v_policy.failure_threshold
          then v_now + make_interval(secs => v_policy.cooldown_seconds)
        else private.kael_ai_provider_circuit_state.circuit_open_until
      end,
      last_failure_at = case when p_succeeded then null else v_now end,
      updated_at = v_now
  returning * into v_state;

  return query
    select v_policy.provider_key,
           coalesce(v_state.circuit_open_until > v_now, false),
           v_state.circuit_open_until,
           v_state.consecutive_failures,
           v_policy.failure_threshold,
           v_policy.cooldown_seconds,
           v_policy.max_attempts,
           v_policy.enabled;
end;
$function$;

revoke all on function public.get_kael_ai_provider_circuit(text)
  from public, anon, authenticated, service_role;
revoke all on function public.record_kael_ai_provider_result(text, boolean)
  from public, anon, authenticated, service_role;

grant execute on function public.get_kael_ai_provider_circuit(text)
  to service_role;
grant execute on function public.record_kael_ai_provider_result(text, boolean)
  to service_role;

comment on table private.kael_ai_provider_policy is
  'Trusted configuration for provider retry limits and circuit-breaker thresholds. A policy must be explicitly added before a provider can be used.';
comment on table private.kael_ai_provider_circuit_state is
  'Persistent consecutive failure counters and open-until timestamp for each configured provider.';
comment on function public.get_kael_ai_provider_circuit(text) is
  'Server-only provider circuit status read. Disabled or unknown providers are not implicitly selected.';
comment on function public.record_kael_ai_provider_result(text, boolean) is
  'Server-only circuit-breaker update. Success resets consecutive failures; failures open the circuit at the configured threshold.';
