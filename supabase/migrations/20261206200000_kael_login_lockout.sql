-- KAEL password-attempt lockout.
-- Store only a keyed HMAC of the normalized email; never store the email or password.
-- Apply only after configuring the server-side login route and secret environment variables.

create table if not exists private.kael_login_attempts (
  identifier_hash text primary key
    check (identifier_hash ~ '^[0-9a-f]{64}$'),
  failed_attempts smallint not null default 0
    check (failed_attempts between 0 and 10),
  window_started_at timestamptz not null default clock_timestamp(),
  locked_until timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);

create index if not exists kael_login_attempts_updated_at_idx
  on private.kael_login_attempts (updated_at);

alter table private.kael_login_attempts enable row level security;

revoke all on table private.kael_login_attempts
  from public, anon, authenticated, service_role;

comment on table private.kael_login_attempts is
  'Temporary login failure counters keyed by a server-side HMAC; contains no raw email or password.';

create or replace function public.kael_login_lock_status(
  p_identifier_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_failed_attempts smallint;
  v_window_started_at timestamptz;
  v_locked_until timestamptz;
  v_now timestamptz := clock_timestamp();
  v_retry_after integer;
begin
  if p_identifier_hash is null
     or p_identifier_hash !~ '^[0-9a-f]{64}$' then
    raise exception using
      errcode = '22023',
      message = 'Invalid login lock identifier.';
  end if;

  select a.failed_attempts, a.window_started_at, a.locked_until
    into v_failed_attempts, v_window_started_at, v_locked_until
  from private.kael_login_attempts as a
  where a.identifier_hash = p_identifier_hash;

  if not found
     or v_window_started_at <= v_now - interval '1 hour'
        and (v_locked_until is null or v_locked_until <= v_now) then
    return jsonb_build_object(
      'locked', false,
      'attempts_remaining', 10,
      'retry_after_seconds', 0
    );
  end if;

  if v_locked_until is not null and v_locked_until > v_now then
    v_retry_after := greatest(
      1,
      ceil(extract(epoch from (v_locked_until - v_now)))::integer
    );

    return jsonb_build_object(
      'locked', true,
      'attempts_remaining', 0,
      'retry_after_seconds', v_retry_after
    );
  end if;

  return jsonb_build_object(
    'locked', false,
    'attempts_remaining', greatest(0, 10 - v_failed_attempts),
    'retry_after_seconds', 0
  );
end;
$function$;

create or replace function public.kael_record_login_failure(
  p_identifier_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_failed_attempts smallint;
  v_window_started_at timestamptz;
  v_locked_until timestamptz;
  v_now timestamptz := clock_timestamp();
  v_retry_after integer;
begin
  if p_identifier_hash is null
     or p_identifier_hash !~ '^[0-9a-f]{64}$' then
    raise exception using
      errcode = '22023',
      message = 'Invalid login lock identifier.';
  end if;

  -- Serialize simultaneous attempts for the same identifier.
  perform pg_advisory_xact_lock(hashtextextended(p_identifier_hash, 0));

  insert into private.kael_login_attempts (
    identifier_hash,
    failed_attempts,
    window_started_at,
    updated_at
  )
  values (p_identifier_hash, 0, v_now, v_now)
  on conflict (identifier_hash) do nothing;

  select a.failed_attempts, a.window_started_at, a.locked_until
    into v_failed_attempts, v_window_started_at, v_locked_until
  from private.kael_login_attempts as a
  where a.identifier_hash = p_identifier_hash
  for update;

  if v_locked_until is not null and v_locked_until > v_now then
    v_retry_after := greatest(
      1,
      ceil(extract(epoch from (v_locked_until - v_now)))::integer
    );

    return jsonb_build_object(
      'locked', true,
      'attempts_remaining', 0,
      'retry_after_seconds', v_retry_after
    );
  end if;

  if v_window_started_at <= v_now - interval '1 hour'
     or (v_locked_until is not null and v_locked_until <= v_now) then
    v_failed_attempts := 1;
    v_window_started_at := v_now;
    v_locked_until := null;
  else
    v_failed_attempts := least(v_failed_attempts + 1, 10);

    if v_failed_attempts >= 10 then
      v_locked_until := v_now + interval '1 hour';
    else
      v_locked_until := null;
    end if;
  end if;

  update private.kael_login_attempts
  set failed_attempts = v_failed_attempts,
      window_started_at = v_window_started_at,
      locked_until = v_locked_until,
      updated_at = v_now
  where identifier_hash = p_identifier_hash;

  -- Opportunistic cleanup: old HMAC-only counters have no continuing purpose.
  delete from private.kael_login_attempts
  where updated_at < v_now - interval '24 hours'
    and identifier_hash <> p_identifier_hash;

  if v_locked_until is not null and v_locked_until > v_now then
    v_retry_after := greatest(
      1,
      ceil(extract(epoch from (v_locked_until - v_now)))::integer
    );

    return jsonb_build_object(
      'locked', true,
      'attempts_remaining', 0,
      'retry_after_seconds', v_retry_after
    );
  end if;

  return jsonb_build_object(
    'locked', false,
    'attempts_remaining', greatest(0, 10 - v_failed_attempts),
    'retry_after_seconds', 0
  );
end;
$function$;

create or replace function public.kael_clear_login_failures(
  p_identifier_hash text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_identifier_hash is null
     or p_identifier_hash !~ '^[0-9a-f]{64}$' then
    raise exception using
      errcode = '22023',
      message = 'Invalid login lock identifier.';
  end if;

  delete from private.kael_login_attempts
  where identifier_hash = p_identifier_hash;
end;
$function$;

-- The functions are callable only by the server-side secret-key client.
revoke all on function public.kael_login_lock_status(text)
  from public, anon, authenticated, service_role;
revoke all on function public.kael_record_login_failure(text)
  from public, anon, authenticated, service_role;
revoke all on function public.kael_clear_login_failures(text)
  from public, anon, authenticated, service_role;

grant execute on function public.kael_login_lock_status(text) to service_role;
grant execute on function public.kael_record_login_failure(text) to service_role;
grant execute on function public.kael_clear_login_failures(text) to service_role;

comment on function public.kael_login_lock_status(text) is
  'Returns lockout state for a server-derived HMAC identifier; service_role only.';
comment on function public.kael_record_login_failure(text) is
  'Atomically records a failed login and locks after ten failures in one hour; service_role only.';
comment on function public.kael_clear_login_failures(text) is
  'Clears failed-login state after a successful password login; service_role only.';
